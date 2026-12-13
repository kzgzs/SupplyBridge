// SupplyBridge (c) 2026 www.djkz.top | 开发者: 微信 XTZDDJ / QQ 248197309 / admin@djkz.top
import {
  BadRequestException,
  ConflictException,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { createHmac, timingSafeEqual } from 'node:crypto';
import { Prisma, type WebhookEvent } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { IncomingOrderDto } from '../orders/dto/order-webhook.dto';
import { OrderIngestionService } from './order-ingestion.service';
import { WebhookNonceService } from './webhook-nonce.service';
import {
  ORDER_WEBHOOK_PROTOCOL_VERSION,
  buildOrderWebhookCanonical,
  hashOrderWebhookRawBody,
  isValidOrderWebhookNonce,
  validateOrderWebhookTimestamp,
  verifyOrderWebhookSignature,
} from './webhook-protocol';

interface PluginSkuItem {
  externalId: string;
  sku: string;
  title: string;
  price: string;
}

export interface PluginSkuSyncDto {
  eventId: string;
  skus: PluginSkuItem[];
}

export interface ConnectTestDto {
  eventId: string;
  topic: 'connect.test';
  timestamp: string;
  siteUrl: string;
}

/** 第四十九阶段：订单 Webhook v2 请求上下文（请求行与认证头），身份只取自服务端校验后的商店配置。 */
export interface OrderWebhookRequestContext {
  method: string;
  path: string;
  headers: {
    signature?: string;
    apiKey?: string;
    protocol?: string;
    timestamp?: string;
    nonce?: string;
  };
}

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

@Injectable()
export class WebhooksService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly ingestion: OrderIngestionService,
    private readonly nonces: WebhookNonceService,
  ) {}

  /** 旧版连接测试/SKU 同步仍使用原始请求体 HMAC（v1），不在本阶段改造范围。 */
  private verify(rawBody: Buffer, signature: string | undefined, secret: string): boolean {
    if (!signature) return false;
    const normalized = signature.startsWith('sha256=') ? signature.slice(7) : signature;
    const provided = Buffer.from(normalized, 'hex');
    const expected = createHmac('sha256', secret).update(rawBody).digest();
    return provided.length === expected.length && timingSafeEqual(provided, expected);
  }

  private verifyApiKey(provided: string | undefined, expected: string | null): boolean {
    if (!expected) return true;
    if (!provided) return false;
    const a = Buffer.from(provided);
    const b = Buffer.from(expected);
    return a.length === b.length && timingSafeEqual(a, b);
  }

  /**
   * 安全审计：只记录错误码、商店/事件标识等排查信息，
   * 绝不写入 webhookSecret、完整签名、Nonce 值或顾客个人信息。
   */
  private async audit(input: {
    tenantId: string;
    storeId: string;
    action: string;
    eventId?: string;
    errorCode: string;
  }): Promise<void> {
    if (!UUID_PATTERN.test(input.tenantId) || !UUID_PATTERN.test(input.storeId)) return;
    await this.prisma.auditLog
      .create({
        data: {
          tenantId: input.tenantId,
          action: input.action,
          resourceType: 'webhook',
          targetId: input.storeId,
          metadata: {
            errorCode: input.errorCode,
            storeId: input.storeId,
            ...(input.eventId ? { eventId: input.eventId } : {}),
          },
        },
      })
      .catch(() => undefined);
  }

  private async authenticateLegacy(
    tenantId: string,
    storeId: string,
    rawBody: Buffer,
    signature: string | undefined,
    apiKey: string | undefined,
  ) {
    const store = await this.prisma.store.findFirst({ where: { id: storeId, tenantId } });
    if (!store) throw new UnauthorizedException('商城不存在');
    if (!store.webhookSecret) throw new UnauthorizedException('商城未配置 Webhook 密钥');
    if (!this.verifyApiKey(apiKey, store.apiKey)) {
      throw new UnauthorizedException('商城连接凭据无效');
    }
    if (!this.verify(rawBody, signature, store.webhookSecret)) {
      throw new UnauthorizedException('Webhook 签名无效');
    }
    return store;
  }

  async connectTest(
    tenantId: string,
    storeId: string,
    signature: string | undefined,
    apiKey: string | undefined,
    rawBody: Buffer,
    input: ConnectTestDto,
  ) {
    await this.authenticateLegacy(tenantId, storeId, rawBody, signature, apiKey);

    let siteUrl = '';
    try {
      siteUrl = new URL(input.siteUrl).origin;
    } catch {
      throw new BadRequestException('站点 URL 非法');
    }

    const settings = ((await this.prisma.store.findUniqueOrThrow({ where: { id: storeId } }))
      .settings ?? {}) as Record<string, unknown>;
    await this.prisma.store.update({
      where: { id: storeId },
      data: { settings: { ...settings, siteUrl } },
    });
    return { ok: true, siteUrl };
  }

  async syncSkus(
    tenantId: string,
    storeId: string,
    signature: string | undefined,
    apiKey: string | undefined,
    rawBody: Buffer,
    input: PluginSkuSyncDto,
  ) {
    await this.authenticateLegacy(tenantId, storeId, rawBody, signature, apiKey);
    if (!Array.isArray(input.skus) || input.skus.length === 0) {
      throw new BadRequestException('SKU 列表为空');
    }

    const beforeProductCount = await this.prisma.product.count({ where: { storeId } });
    return this.prisma.$transaction(async (tx) => {
      const beforeSkus = await tx.productSku.count({
        where: { product: { storeId } },
      });
      let createdSkus = 0;
      void createdSkus;

      for (const item of input.skus) {
        const externalId = String(item.externalId);
        const skuCode = String(item.sku);
        const product = await tx.product.upsert({
          where: { storeId_externalId: { storeId, externalId } },
          update: { title: item.title },
          create: {
            tenantId,
            storeId,
            externalId,
            title: item.title,
            status: 'ACTIVE',
          },
        });
        const existingSku = await tx.productSku.findUnique({
          where: { productId_externalSku: { productId: product.id, externalSku: skuCode } },
        });
        if (!existingSku) {
          await tx.productSku.create({
            data: { tenantId, productId: product.id, externalSku: skuCode, status: 'ACTIVE' },
          });
          createdSkus += 1;
        }
      }

      const productCount = await tx.product.count({ where: { storeId } });
      const skuCount = await tx.productSku.count({
        where: { product: { storeId } },
      });
      return {
        ok: true,
        total: input.skus.length,
        createdProducts: productCount - beforeProductCount,
        createdSkus: skuCount - beforeSkus,
      };
    });
  }

  private async loadOrderSnapshot(storeId: string, externalOrderId: string) {
    return this.prisma.order.findUnique({
      where: { storeId_externalOrderId: { storeId, externalOrderId } },
      include: { purchaseOrders: { include: { items: true, shipments: true } }, items: true },
    });
  }

  /**
   * 第四十九阶段：订单 Webhook v2 安全入口。
   * 管线顺序：商店身份 → 协议版本 → 时间窗 → Nonce 格式 → Canonical 验签
   * → Nonce 原子消费 → 事件幂等/内容冲突 → 新建接入或订单更新。
   */
  /** 售后申请入站（WP 退款钩子）：与订单同一 V2 签名契约；按 SKU 匹配明细落库。 */
  async receiveAfterSales(
    tenantId: string,
    storeId: string,
    context: OrderWebhookRequestContext,
    rawBody: Buffer,
    input: { externalOrderId?: string; type?: string; reason?: string; currency?: string; items?: Array<{ sku?: string; quantity?: number; title?: string }> },
  ) {
    if (!UUID_PATTERN.test(tenantId) || !UUID_PATTERN.test(storeId)) throw new UnauthorizedException('商城不存在');
    const store = await this.prisma.store.findFirst({ where: { id: storeId, tenantId } });
    if (!store || !store.webhookSecret) throw new UnauthorizedException('商城不存在或未配置 Webhook 密钥');
    if (!this.verifyApiKey(context.headers.apiKey, store.apiKey)) throw new UnauthorizedException('商城连接凭据无效');
    if (context.headers.protocol !== ORDER_WEBHOOK_PROTOCOL_VERSION) throw new UnauthorizedException('WEBHOOK_PROTOCOL_UPGRADE_REQUIRED');
    const tsCheck = validateOrderWebhookTimestamp(context.headers.timestamp, Math.floor(Date.now() / 1000));
    if (!tsCheck.ok) throw new BadRequestException(tsCheck.code);
    if (!isValidOrderWebhookNonce(context.headers.nonce)) throw new BadRequestException('WEBHOOK_NONCE_INVALID');
    const canonical = buildOrderWebhookCanonical({
      version: ORDER_WEBHOOK_PROTOCOL_VERSION,
      method: context.method,
      path: context.path,
      tenantId,
      storeId,
      timestamp: context.headers.timestamp as string,
      nonce: context.headers.nonce as string,
      bodyHash: hashOrderWebhookRawBody(rawBody),
    });
    if (!verifyOrderWebhookSignature(store.webhookSecret, canonical, context.headers.signature)) throw new UnauthorizedException('Webhook 签名无效');

    const order = await this.prisma.order.findFirst({
      where: { externalOrderId: String(input.externalOrderId ?? ''), storeId, tenantId },
      include: { items: { include: { sku: true } } },
    });
    if (!order) throw new BadRequestException('销售订单不存在');
    const type = input.type === 'REFUND' ? 'REFUND' : input.type === 'EXCHANGE' ? 'EXCHANGE' : 'RETURN';
    const lines = (input.items ?? [])
      .map((it) => {
        const oi = order.items.find((x) => x.sku.externalSku === String(it.sku ?? ''));
        if (!oi) return null;
        const qty = Math.max(1, Math.min(Number(it.quantity ?? 1), oi.quantity));
        return { orderItemId: oi.id, quantity: qty, refundAmount: new Prisma.Decimal(oi.salePrice).mul(qty) };
      })
      .filter((x): x is { orderItemId: string; quantity: number; refundAmount: Prisma.Decimal } => x !== null);
    if (!lines.length) throw new BadRequestException('售后明细与订单 SKU 不匹配');
    const existing = await this.prisma.afterSalesCase.findFirst({ where: { orderId: order.id, status: { in: ['REQUESTED', 'APPROVED'] } } });
    if (existing) return { ok: true, duplicate: true, caseId: existing.id };
    const refundTotal = lines.reduce((s, l) => s.add(l.refundAmount), new Prisma.Decimal(0));
    const created = await this.prisma.afterSalesCase.create({
      data: {
        tenantId,
        orderId: order.id,
        type,
        reason: String(input.reason ?? '客户售后申请'),
        currency: input.currency || order.currency,
        refundAmount: refundTotal,
        items: { create: lines.map((l) => ({ tenantId, orderItemId: l.orderItemId, quantity: l.quantity, refundAmount: l.refundAmount })) },
      },
    });
    return { ok: true, caseId: created.id };
  }

  async receiveOrder(
    tenantId: string,
    storeId: string,
    context: OrderWebhookRequestContext,
    rawBody: Buffer,
    input: IncomingOrderDto,
  ) {
    if (!UUID_PATTERN.test(tenantId) || !UUID_PATTERN.test(storeId)) {
      throw new UnauthorizedException('商城不存在');
    }

    const store = await this.prisma.store.findFirst({ where: { id: storeId, tenantId } });
    if (!store) {
      await this.audit({
        tenantId,
        storeId,
        action: 'webhook.identity_rejected',
        eventId: input.eventId,
        errorCode: 'STORE_NOT_FOUND',
      });
      throw new UnauthorizedException('商城不存在');
    }
    if (!store.webhookSecret) throw new UnauthorizedException('商城未配置 Webhook 密钥');
    if (!this.verifyApiKey(context.headers.apiKey, store.apiKey)) {
      await this.audit({
        tenantId,
        storeId,
        action: 'webhook.identity_rejected',
        eventId: input.eventId,
        errorCode: 'API_KEY_MISMATCH',
      });
      throw new UnauthorizedException('商城连接凭据无效');
    }

    // 第五十阶段：区分旧版插件（无协议头，V1 原始 Body HMAC）与未知协议版本。
    // 订单入口不提供永久 V1 回退，旧插件必须升级，错误码明确可识别以便插件侧提示。
    if (!context.headers.protocol) {
      await this.audit({
        tenantId,
        storeId,
        action: 'webhook.protocol_rejected',
        eventId: input.eventId,
        errorCode: 'WEBHOOK_PROTOCOL_UPGRADE_REQUIRED',
      });
      throw new UnauthorizedException('WEBHOOK_PROTOCOL_UPGRADE_REQUIRED');
    }
    if (context.headers.protocol !== ORDER_WEBHOOK_PROTOCOL_VERSION) {
      await this.audit({
        tenantId,
        storeId,
        action: 'webhook.protocol_rejected',
        eventId: input.eventId,
        errorCode: 'WEBHOOK_PROTOCOL_UNSUPPORTED',
      });
      throw new UnauthorizedException('Webhook 协议版本不受支持');
    }

    const timestampCheck = validateOrderWebhookTimestamp(
      context.headers.timestamp,
      Math.floor(Date.now() / 1000),
    );
    if (!timestampCheck.ok) {
      await this.audit({
        tenantId,
        storeId,
        action: 'webhook.timestamp_rejected',
        eventId: input.eventId,
        errorCode: timestampCheck.code,
      });
      throw new BadRequestException(timestampCheck.code);
    }

    if (!isValidOrderWebhookNonce(context.headers.nonce)) {
      await this.audit({
        tenantId,
        storeId,
        action: 'webhook.nonce_rejected',
        eventId: input.eventId,
        errorCode: 'WEBHOOK_NONCE_INVALID',
      });
      throw new BadRequestException('WEBHOOK_NONCE_INVALID');
    }

    const requestHash = hashOrderWebhookRawBody(rawBody);
    const canonical = buildOrderWebhookCanonical({
      version: ORDER_WEBHOOK_PROTOCOL_VERSION,
      method: context.method,
      path: context.path,
      tenantId,
      storeId,
      timestamp: context.headers.timestamp as string,
      nonce: context.headers.nonce as string,
      bodyHash: requestHash,
    });
    if (!verifyOrderWebhookSignature(store.webhookSecret, canonical, context.headers.signature)) {
      await this.prisma.webhookEvent
        .create({
          data: {
            tenantId,
            storeId,
            eventId: input.eventId,
            topic: input.topic,
            payload: input as never,
            requestHash,
            signatureValid: false,
            status: 'IGNORED',
            errorMessage: '签名校验失败',
          },
        })
        .catch(() => undefined);
      await this.audit({
        tenantId,
        storeId,
        action: 'webhook.signature_rejected',
        eventId: input.eventId,
        errorCode: 'SIGNATURE_INVALID',
      });
      throw new UnauthorizedException('Webhook 签名无效');
    }

    // 验签通过后才消费 Nonce：未认证请求不能写入防重放状态，也不能影响合法请求。
    const nonceResult = await this.nonces.consume({
      tenantId,
      storeId,
      nonce: context.headers.nonce as string,
      eventId: input.eventId,
    });
    if (nonceResult === 'REPLAY_DETECTED') {
      await this.audit({
        tenantId,
        storeId,
        action: 'webhook.nonce_replay',
        eventId: input.eventId,
        errorCode: 'REPLAY_DETECTED',
      });
      throw new ConflictException('REPLAY_DETECTED');
    }

    // 同一 eventId：相同请求体 = 合法幂等重复；不同请求体 = 内容冲突，禁止覆盖。
    const existingEvent = await this.prisma.webhookEvent.findUnique({
      where: { storeId_eventId: { storeId, eventId: input.eventId } },
    });
    if (existingEvent) {
      if (existingEvent.requestHash && existingEvent.requestHash !== requestHash) {
        await this.audit({
          tenantId,
          storeId,
          action: 'webhook.event_conflict',
          eventId: input.eventId,
          errorCode: 'EVENT_CONTENT_CONFLICT',
        });
        throw new ConflictException('EVENT_CONTENT_CONFLICT');
      }
      return { duplicate: true, idempotent: true, event: existingEvent, result: await this.loadOrderSnapshot(storeId, input.externalOrderId) };
    }

    let event: WebhookEvent;
    try {
      event = await this.prisma.webhookEvent.create({
        data: {
          tenantId,
          storeId,
          eventId: input.eventId,
          topic: input.topic,
          payload: input as never,
          requestHash,
          signatureValid: true,
          status: 'RECEIVED',
        },
      });
    } catch (error) {
      // 并发投递：唯一约束兜底，重新加载后走同一套幂等/冲突判定。
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2002'
      ) {
        const raced = await this.prisma.webhookEvent.findUniqueOrThrow({
          where: { storeId_eventId: { storeId, eventId: input.eventId } },
        });
        if (raced.requestHash && raced.requestHash !== requestHash) {
          await this.audit({
            tenantId,
            storeId,
            action: 'webhook.event_conflict',
            eventId: input.eventId,
            errorCode: 'EVENT_CONTENT_CONFLICT',
          });
          throw new ConflictException('EVENT_CONTENT_CONFLICT');
        }
        return { duplicate: true, idempotent: true, event: raced, result: await this.loadOrderSnapshot(storeId, input.externalOrderId) };
      }
      throw error;
    }

    // 订单已存在：不同 eventId 的合法更新走时序保护路径，绝不重复采购。
    const existingOrder = await this.prisma.order.findUnique({
      where: { storeId_externalOrderId: { storeId, externalOrderId: input.externalOrderId } },
      select: { id: true },
    });
    if (existingOrder) {
      const update = await this.ingestion.applyOrderUpdate(tenantId, storeId, input, event);
      return { duplicate: false, updated: true, ...update };
    }

    try {
      const result = await this.ingestion.ingest(tenantId, storeId, input, event);
      return { duplicate: false, updated: false, result };
    } catch (error) {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2002'
      ) {
        // 并发下另一请求已创建订单：本请求转安全更新路径，不产生重复订单/采购单。
        const update = await this.ingestion.applyOrderUpdate(tenantId, storeId, input, event);
        return { duplicate: false, updated: true, ...update };
      }
      await this.prisma.webhookEvent
        .update({
          where: { id: event.id },
          data: {
            status: 'FAILED',
            errorMessage: error instanceof Error ? error.message : String(error),
          },
        })
        .catch(() => undefined);
      throw error;
    }
  }
}

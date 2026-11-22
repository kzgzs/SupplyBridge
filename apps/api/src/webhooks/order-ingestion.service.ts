// SupplyBridge (c) 2026 www.djkz.top | 开发者: 微信 XTZDDJ / QQ 248197309 / admin@djkz.top
import { BadRequestException, Injectable } from '@nestjs/common';
import {
  OrderStatus,
  Prisma,
  PurchaseOrderStatus,
  type ProductMapping,
  type ProductSku,
  type WebhookEvent,
  type Order,
} from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { FulfillmentStateService, ORDER_TRANSITIONS } from '../fulfillment/state-machine';
import { InventoryReservationService } from '../inventory/inventory-reservation.service';
import { IncomingOrderDto } from '../orders/dto/order-webhook.dto';

interface Candidate extends ProductMapping {
  supplierProduct: {
    id: string;
    supplierId: string;
    title: string;
    costPrice: Prisma.Decimal;
    currency: string;
    isActive: boolean;
  };
  latestQuantity: number | null;
  latestTrustStatus: 'TRUSTED' | 'STALE' | 'UNKNOWN' | null;
}

interface PlannedLine {
  incoming: IncomingOrderDto['items'][number];
  sku: ProductSku | null;
  candidates: Candidate[];
  selectedCandidate: Candidate | null;
  reserved: boolean;
  eligible: boolean;
  reason?: string;
}

const ALLOWED_INCOMING_STATUSES = new Set(['PAID', 'PROCESSING']);

// 第四十九阶段：插件 map_status 的输出域与本地订单状态机枚举的映射。
// 不在表内的状态字符串按未知状态安全忽略，不猜测、不伪造状态。
const INCOMING_STATUS_TO_ORDER: Record<string, OrderStatus> = {
  PENDING: OrderStatus.PENDING,
  PAID: OrderStatus.PAID,
  PROCESSING: OrderStatus.PROCESSING,
  COMPLETED: OrderStatus.COMPLETED,
  CANCELLED: OrderStatus.CANCELLED,
  REFUNDED: OrderStatus.REFUNDED,
};

export interface OrderUpdateResult {
  order: Order;
  statusApplied: boolean;
  stale: boolean;
  note: string | null;
}

function parseEventTime(value: string | undefined): Date | null {
  if (!value) return null;
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime()) ? null : parsed;
}

@Injectable()
export class OrderIngestionService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly states: FulfillmentStateService,
    private readonly reservations: InventoryReservationService,
  ) {}

  private async candidatesForSku(skuId: string): Promise<Candidate[]> {
    const mappings = await this.prisma.productMapping.findMany({
      where: { skuId, isEnabled: true },
      orderBy: { priority: 'asc' },
      include: {
        supplierProduct: {
          select: {
            id: true,
            supplierId: true,
            title: true,
            costPrice: true,
            currency: true,
            isActive: true,
          },
        },
      },
    });
    return Promise.all(
      mappings.map(async (mapping) => {
        const latestSnapshot = await this.prisma.inventorySnapshot.findFirst({
          where: { supplierProductId: mapping.supplierProduct.id },
          orderBy: { observedAt: 'desc' },
          select: { quantity: true, trustStatus: true },
        });
        return {
          ...mapping,
          latestQuantity: latestSnapshot?.trustStatus === 'TRUSTED'
            ? latestSnapshot.quantity
            : null,
          latestTrustStatus: latestSnapshot?.trustStatus ?? null,
        };
      }),
    );
  }

  private evaluate(
    candidate: Candidate,
    line: IncomingOrderDto['items'][number],
  ): string | null {
    if (!candidate.supplierProduct.isActive) return '供应商商品已停用';
    if (candidate.latestQuantity === null) {
      return candidate.latestTrustStatus
        ? `库存快照状态为 ${candidate.latestTrustStatus}，不能作为自动采购依据`
        : '没有可信库存记录';
    }
    if (candidate.latestQuantity < line.quantity) return '供应商报告库存不足';
    const cost = candidate.supplierProduct.costPrice;
    const sale = new Prisma.Decimal(line.salePrice);
    if (candidate.maxPurchasePrice && cost.greaterThan(candidate.maxPurchasePrice)) {
      return '采购价高于最高采购价';
    }
    if (candidate.minMarginRate && sale.greaterThan(0)) {
      const margin = sale.minus(cost).dividedBy(sale);
      if (margin.lessThan(candidate.minMarginRate)) return '毛利率低于规则下限';
    }
    return null;
  }

  async ingest(
    tenantId: string,
    storeId: string,
    input: IncomingOrderDto,
    event: WebhookEvent,
  ): Promise<unknown> {
    if (!ALLOWED_INCOMING_STATUSES.has(input.status)) {
      throw new BadRequestException(`订单状态 ${input.status} 不允许自动推单`);
    }

    const planned: PlannedLine[] = [];
    for (const line of input.items) {
      const sku = await this.prisma.productSku.findFirst({
        where: {
          externalSku: line.sku,
          product: { storeId },
          tenantId,
          status: 'ACTIVE',
        },
      });
      if (!sku) {
        planned.push({
          incoming: line,
          sku: null,
          candidates: [],
          selectedCandidate: null,
          reserved: false,
          eligible: false,
          reason: '商城 SKU 未配置映射',
        });
        continue;
      }

      const allCandidates = await this.candidatesForSku(sku.id);
      const candidates: Candidate[] = [];
      let reason = allCandidates.length ? '没有可用供应商' : '商城 SKU 未配置映射';
      for (const candidate of allCandidates) {
        const issue = this.evaluate(candidate, line);
        if (!issue) candidates.push(candidate);
        else if (candidates.length === 0 && reason === '没有可用供应商') reason = issue;
      }
      planned.push({
        incoming: line,
        sku,
        candidates: allCandidates,
        selectedCandidate: null,
        reserved: false,
        eligible: candidates.length > 0,
        reason: candidates.length ? undefined : reason,
      });
    }

    return this.prisma.$transaction(async (tx) => {
      const totalSale = input.items.reduce(
        (sum, item) => sum + item.salePrice * item.quantity,
        0,
      );
      const order = await tx.order.create({
        data: {
          tenantId,
          storeId,
          externalOrderId: input.externalOrderId,
          orderNumber: input.orderNumber ?? input.externalOrderId,
          status: 'PAID',
          currency: input.currency ?? 'CNY',
          totalSaleAmount: new Prisma.Decimal(totalSale.toFixed(4)),
          customerRef: input.customerRef ?? null,
          shippingAddress: (input.shippingAddress ?? null) as Prisma.InputJsonValue,
          placedAt: new Date(),
          // 第四十九阶段：建单即记录业务时间水位，供后续更新事件做乱序判定。
          ...(parseEventTime(input.dateModified)
            ? { lastEventModifiedAt: parseEventTime(input.dateModified) as Date }
            : {}),
          rawPayload: input as unknown as Prisma.InputJsonValue,
        },
      });

      await tx.orderItem.createMany({
        data: planned
          .filter((line) => line.candidates.length > 0)
          .map((line) => ({
            tenantId,
            orderId: order.id,
            skuId: line.sku!.id,
            quantity: line.incoming.quantity,
            salePrice: new Prisma.Decimal(line.incoming.salePrice.toFixed(4)),
            currency: input.currency ?? 'CNY',
            titleSnapshot: line.incoming.title,
            lineTotal: new Prisma.Decimal(
              (line.incoming.salePrice * line.incoming.quantity).toFixed(4),
            ),
          })),
      });
      const orderItems = await tx.orderItem.findMany({ where: { orderId: order.id } });

      for (const line of planned.filter((item) => item.candidates.length > 0)) {
        const dbOrderItem = orderItems.find(
          (item) =>
            item.skuId === line.sku!.id && item.quantity === line.incoming.quantity,
        );
        if (!dbOrderItem) continue;

        for (const candidate of line.candidates) {
          if (this.evaluate(candidate, line.incoming)) continue;
          try {
            await this.reservations.reserve(tx, {
              tenantId,
              supplierProductId: candidate.supplierProduct.id,
              skuId: line.sku!.id,
              orderId: order.id,
              orderItemId: dbOrderItem.id,
              quantity: line.incoming.quantity,
              reason: '订单接入创建本地库存预留',
              idempotencyKey: `${event.id}:${line.incoming.sku}:${candidate.supplierProduct.id}`,
            });
            line.reserved = true;
            line.selectedCandidate = candidate;
            break;
          } catch (error) {
            if (error instanceof BadRequestException) continue;
            throw error;
          }
        }

        if (!line.reserved) {
          line.selectedCandidate = line.candidates[0] ?? null;
          line.reason = line.reason ?? '本地可分配库存不足，进入人工处理';
        }
      }

      const candidateLines = planned.filter((line) => line.selectedCandidate);
      const failedReservation = candidateLines.some((line) => !line.reserved);
      if (failedReservation) {
        await this.reservations.releaseUnlinkedForOrder(tx, {
          tenantId,
          orderId: order.id,
          reason: '订单存在无法预留库存的商品，回滚全部本地预留',
          idempotencyKey: `${order.id}:partial-reservation`,
        });
        candidateLines.forEach((line) => {
          line.reserved = false;
        });
      }
      const groups = new Map<string, PlannedLine[]>();
      for (const line of planned) {
        if (!line.selectedCandidate) continue;
        const key = line.selectedCandidate.supplierProduct.supplierId;
        groups.set(key, [...(groups.get(key) ?? []), line]);
      }

      const purchaseOrders: Prisma.PurchaseOrderGetPayload<{ include: { items: true } }>[] = [];
      for (const lines of groups.values()) {
        const first = lines[0].selectedCandidate!;
        const hasReserved = lines.some((line) => line.reserved);
        const status: PurchaseOrderStatus = hasReserved
          ? 'PENDING_ACCEPTANCE'
          : 'MANUAL_REVIEW';
        this.states.assertPurchaseOrderTransition('DRAFT', status);
        const reason = lines.find((line) => !line.reserved)?.reason;
        const total = lines.reduce(
          (sum, line) =>
            sum.plus(
              line.selectedCandidate!.supplierProduct.costPrice.times(
                line.incoming.quantity,
              ),
            ),
          new Prisma.Decimal(0),
        );
        const po = await tx.purchaseOrder.create({
          data: {
            tenantId,
            orderId: order.id,
            supplierId: first.supplierProduct.supplierId,
            status,
            currency: first.supplierProduct.currency,
            totalCost: total,
            statusReason: reason ?? null,
            frozenAt: new Date(),
          },
          include: { items: true },
        });

        const linkedOrderItemIds: string[] = [];
        for (const line of lines) {
          const candidate = line.selectedCandidate!;
          const cost = candidate.supplierProduct.costPrice;
          const purchaseOrderItem = await tx.purchaseOrderItem.create({
            data: {
              tenantId,
              purchaseOrderId: po.id,
              orderItemId: orderItems.find(
                (dbItem) =>
                  dbItem.skuId === line.sku!.id &&
                  dbItem.quantity === line.incoming.quantity,
              )!.id,
              supplierProductId: candidate.supplierProduct.id,
              quantity: line.incoming.quantity,
              costPrice: cost,
              currency: candidate.supplierProduct.currency,
              lineCost: cost.times(line.incoming.quantity),
            },
          });
          linkedOrderItemIds.push(purchaseOrderItem.orderItemId);
        }

        await this.reservations.linkToPurchaseOrder(tx, {
          tenantId,
          orderId: order.id,
          purchaseOrderId: po.id,
          orderItemIds: linkedOrderItemIds,
        });
        purchaseOrders.push(po);

        if (status === 'PENDING_ACCEPTANCE') {
          await tx.outboxTask.create({
            data: {
              tenantId,
              topic: 'supplier.purchase_order.created',
              idempotencyKey: po.id,
              payload: {
                idempotencyKey: po.id,
                purchaseOrderId: po.id,
                supplierId: po.supplierId,
                tenantId,
                currency: po.currency,
                items: lines.map((line) => ({
                  supplierProductId: line.selectedCandidate!.supplierProduct.id,
                  title: line.incoming.title,
                  quantity: line.incoming.quantity,
                  costPrice:
                    line.selectedCandidate!.supplierProduct.costPrice.toFixed(4),
                })),
              },
            },
          });
        }
      }

      const nextStatus = planned.some((line) => line.reserved)
        ? OrderStatus.PROCESSING
        : OrderStatus.PAID;
      this.states.assertOrderTransition('PAID', nextStatus);
      await tx.order.update({ where: { id: order.id }, data: { status: nextStatus } });
      const unmapped = planned
        .filter((line) => line.selectedCandidate === null)
        .map((line) => line.reason);
      await tx.webhookEvent.update({
        where: { id: event.id },
        data: {
          status: unmapped.length ? 'FAILED' : 'PROCESSED',
          processedAt: new Date(),
          errorMessage: unmapped.length ? unmapped.join('; ') : null,
        },
      });

      return tx.order.findUniqueOrThrow({
        where: { id: order.id },
        include: {
          items: true,
          purchaseOrders: { include: { items: true, shipments: true } },
        },
      });
    });
  }

  /**
   * 第四十九阶段：同一外部订单后续合法更新事件的安全处理。
   *
   * 不变量：
   * - 绝不新建订单、采购单、采购尝试或 Outbox 任务；
   * - 事件新旧只依据 WooCommerce date_modified（业务时间），不使用服务端接收时间；
   * - 旧事件晚到只记录、不覆盖新状态；无法确定新旧时交给状态机拦截非法回退；
   * - 不影响采购的普通字段变化不会产生任何采购副作用（本方法根本不触碰采购链路）。
   */
  async applyOrderUpdate(
    tenantId: string,
    storeId: string,
    input: IncomingOrderDto,
    event: WebhookEvent,
  ): Promise<OrderUpdateResult> {
    return this.prisma.$transaction(async (tx) => {
      const existing = await tx.order.findUnique({
        where: { storeId_externalOrderId: { storeId, externalOrderId: input.externalOrderId } },
      });
      if (!existing || existing.tenantId !== tenantId) {
        throw new BadRequestException('更新事件对应的订单不存在或租户不匹配');
      }

      const incomingModified = parseEventTime(input.dateModified);
      const stale =
        incomingModified !== null &&
        existing.lastEventModifiedAt !== null &&
        incomingModified.getTime() < existing.lastEventModifiedAt.getTime();

      const target = INCOMING_STATUS_TO_ORDER[input.status];
      let note: string | null = null;
      let statusApplied = false;

      if (!target) {
        note = `未知订单状态 ${input.status}，已忽略状态更新`;
      } else if (stale) {
        note = '旧事件晚到：date_modified 早于已接受事件，已忽略状态覆盖';
      } else if (target === existing.status) {
        note = '状态未变化，按幂等更新处理';
      } else if (!this.states.canTransition(ORDER_TRANSITIONS, existing.status, target)) {
        // 状态机兜底：例如 PROCESSING 不得被旧 Webhook 回退为 PAID。
        note = `状态机拦截非法流转：${existing.status} -> ${target}`;
      } else {
        await tx.order.update({
          where: { id: existing.id },
          data: {
            status: target,
            // 只接受可信业务时间；缺失时保留原值，绝不以接收时间冒充。
            ...(incomingModified !== null
              ? {
                  lastEventModifiedAt:
                    existing.lastEventModifiedAt &&
                    existing.lastEventModifiedAt.getTime() > incomingModified.getTime()
                      ? existing.lastEventModifiedAt
                      : incomingModified,
                }
              : {}),
          },
        });
        statusApplied = true;
      }

      if (incomingModified !== null && !statusApplied) {
        // 即使状态被忽略，也要推进业务时间水位，保证后续更旧事件继续被识别为晚到。
        await tx.order.update({
          where: { id: existing.id },
          data: {
            lastEventModifiedAt:
              existing.lastEventModifiedAt &&
              existing.lastEventModifiedAt.getTime() > incomingModified.getTime()
                ? existing.lastEventModifiedAt
                : incomingModified,
          },
        });
      }

      await tx.webhookEvent.update({
        where: { id: event.id },
        data: {
          status: 'PROCESSED',
          processedAt: new Date(),
          errorMessage: note,
        },
      });

      const order = await tx.order.findUniqueOrThrow({ where: { id: existing.id } });
      return { order, statusApplied, stale, note };
    });
  }
}

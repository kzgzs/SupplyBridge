// SupplyBridge (c) 2026 www.djkz.top | 开发者: 微信 XTZDDJ / QQ 248197309 / admin@djkz.top
import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { randomBytes } from 'node:crypto';
import { PrismaService } from '../prisma/prisma.service';

/**
 * 商城（Store）管理：创建商店并下发 WP 插件连接所需的 5 项参数。
 *  - 创建时生成 externalId、apiKey（sb_ 前缀）、webhookSecret（whsec_ 前缀）；
 *  - apiKey/webhookSecret 仅在创建或显式「查看凭据」时返回明文，其余列表接口一律脱敏；
 *  - 租户隔离：仅返回当前租户（user.tenantId）名下的商店。
 */
@Injectable()
export class StoresService {
  constructor(private readonly prisma: PrismaService) {}

  /** 创建 WooCommerce 商店，返回完整连接参数（明文仅此一次，请妥善保存）。 */
  async create(tenantId: string, dto: { name: string; platform?: string }, actorId: string) {
    const platform = (dto.platform || 'WOOCOMMERCE').toUpperCase();
    if (platform !== 'WOOCOMMERCE') {
      throw new BadRequestException('当前仅支持 WooCommerce 商店');
    }
    const name = dto.name.trim();
    if (!name) throw new BadRequestException('请填写商店名称');

    const apiKey = `sb_${randomBytes(24).toString('hex')}`;
    const webhookSecret = `whsec_${randomBytes(24).toString('hex')}`;
    const externalId = `wc-${randomBytes(6).toString('hex')}`;

    const store = await this.prisma.store.create({
      data: {
        tenantId,
        platform: 'WOOCOMMERCE',
        externalId,
        name,
        currency: 'CNY',
        status: 'ACTIVE',
        apiKey,
        webhookSecret,
        settings: {},
      },
    });

    await this.prisma.auditLog.create({
      data: { tenantId, actorId, action: 'store.create', resourceType: 'store', targetId: store.id, metadata: { name, platform } },
    });

    return {
      id: store.id,
      name: store.name,
      platform: store.platform,
      externalId: store.externalId,
      status: store.status,
      createdAt: store.createdAt,
      // 连接参数（明文仅创建时返回）
      connection: {
        saas_url: this.saasUrlHint(),
        tenant_id: tenantId,
        store_id: store.id,
        api_key: apiKey,
        webhook_secret: webhookSecret,
      },
    };
  }

  /** 当前租户名下商店列表（凭据脱敏，不返回明文）。 */
  async list(tenantId: string) {
    const stores = await this.prisma.store.findMany({
      where: { tenantId },
      orderBy: { createdAt: 'desc' },
    });
    return stores.map((s) => ({
      id: s.id,
      name: s.name,
      platform: s.platform,
      externalId: s.externalId,
      status: s.status,
      hasApiKey: Boolean(s.apiKey),
      hasWebhookSecret: Boolean(s.webhookSecret),
      apiKeyRotatedAt: s.apiKeyRotatedAt,
      siteUrl: this.siteUrlOf(s.settings),
      createdAt: s.createdAt,
    }));
  }

  /** 查看单个商店的连接参数（显式查看，明文返回；需归属校验）。 */
  async credentials(tenantId: string, storeId: string, actorId: string) {
    const store = await this.prisma.store.findFirst({ where: { id: storeId, tenantId } });
    if (!store) throw new NotFoundException('商城不存在');
    if (!store.apiKey || !store.webhookSecret) {
      throw new BadRequestException('该商店缺少 apiKey/webhookSecret，请使用「轮换凭据」重新生成');
    }
    await this.prisma.auditLog.create({
      data: { tenantId, actorId, action: 'store.credentials.view', resourceType: 'store', targetId: storeId },
    });
    return {
      id: store.id,
      name: store.name,
      connection: {
        saas_url: this.saasUrlHint(),
        tenant_id: tenantId,
        store_id: store.id,
        api_key: store.apiKey,
        webhook_secret: store.webhookSecret,
      },
    };
  }

  /** 重命名商店。 */
  async rename(tenantId: string, storeId: string, name: string, actorId: string) {
    const store = await this.prisma.store.findFirst({ where: { id: storeId, tenantId } });
    if (!store) throw new NotFoundException('商城不存在');
    const trimmed = name.trim();
    if (trimmed.length < 2) throw new BadRequestException('商店名称至少 2 个字');
    const updated = await this.prisma.store.update({ where: { id: storeId }, data: { name: trimmed } });
    await this.prisma.auditLog.create({
      data: { tenantId, actorId, action: 'store.rename', resourceType: 'store', targetId: storeId },
    });
    return { id: updated.id, name: updated.name };
  }

  /** 停用/启用商店（停用后插件推单/连接被拒绝）。 */
  async setStatus(tenantId: string, storeId: string, status: 'ACTIVE' | 'DISCONNECTED', actorId: string) {
    const store = await this.prisma.store.findFirst({ where: { id: storeId, tenantId } });
    if (!store) throw new NotFoundException('商城不存在');
    const updated = await this.prisma.store.update({ where: { id: storeId }, data: { status } });
    await this.prisma.auditLog.create({
      data: { tenantId, actorId, action: 'store.status', resourceType: 'store', targetId: storeId, metadata: { status } },
    });
    return { id: updated.id, status: updated.status };
  }

  private siteUrlOf(settings: unknown): string {
    if (settings && typeof settings === 'object') {
      const u = (settings as Record<string, unknown>).siteUrl;
      if (typeof u === 'string' && u) return u;
    }
    return '';
  }

  /** 平台自身地址无法从后端可靠推导，仅作占位提示；实际以用户浏览器地址栏为准。 */
  private saasUrlHint(): string {
    return 'https://sb.djkz.top';
  }
}

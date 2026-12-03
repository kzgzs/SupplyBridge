// SupplyBridge (c) 2026 www.djkz.top | 开发者: 微信 XTZDDJ / QQ 248197309 / admin@djkz.top
import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { createHash, randomBytes } from 'node:crypto';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';

/** 第九十二阶段：开放 API Key 管理 + 事件订阅管理 + 只读数据出口。
 *  Key 明文仅创建时返回一次，库中只存哈希；订阅 secret 用于 HMAC 投递签名。 */
@Injectable()
export class OpenApiService {
  constructor(private readonly prisma: PrismaService) {}

  // ---------- Key 管理 ----------

  async createKey(tenantId: string, name: string) {
    if (!name?.trim()) throw new BadRequestException('名称必填');
    const plain = `sb_${randomBytes(24).toString('hex')}`;
    const record = await this.prisma.openApiKey.create({
      data: { tenantId, name: name.trim(), keyPrefix: plain.slice(0, 11), keyHash: createHash('sha256').update(plain, 'utf8').digest('hex') },
    });
    await this.audit(tenantId, 'openapi.key_created', record.id);
    return { id: record.id, name: record.name, keyPrefix: record.keyPrefix, createdAt: record.createdAt, apiKey: plain, notice: '明文仅此一次返回，请妥善保存' };
  }

  listKeys(tenantId: string) {
    return this.prisma.openApiKey.findMany({
      where: { tenantId },
      select: { id: true, name: true, keyPrefix: true, status: true, lastUsedAt: true, revokedAt: true, createdAt: true },
      orderBy: { createdAt: 'desc' },
    });
  }

  async revokeKey(tenantId: string, id: string) {
    const key = await this.prisma.openApiKey.findFirst({ where: { id, tenantId } });
    if (!key) throw new NotFoundException('Key 不存在');
    if (key.status === 'REVOKED') return { id, status: 'REVOKED' as const };
    await this.prisma.openApiKey.update({ where: { id }, data: { status: 'REVOKED', revokedAt: new Date() } });
    await this.audit(tenantId, 'openapi.key_revoked', id);
    return { id, status: 'REVOKED' as const };
  }

  // ---------- 事件订阅 ----------

  async createSubscription(tenantId: string, dto: { url: string; events?: string[] }) {
    if (!dto.url?.startsWith('https://')) throw new BadRequestException('订阅 URL 必须为 https');
    const secret = randomBytes(24).toString('hex');
    const record = await this.prisma.eventSubscription.create({
      data: { tenantId, url: dto.url, events: (dto.events ?? []) as Prisma.InputJsonValue, secret },
    });
    await this.audit(tenantId, 'openapi.subscription_created', record.id);
    return record;
  }

  listSubscriptions(tenantId: string) {
    return this.prisma.eventSubscription.findMany({ where: { tenantId }, orderBy: { createdAt: 'desc' } });
  }

  async updateSubscription(tenantId: string, id: string, dto: { url?: string; events?: string[]; enabled?: boolean }) {
    const sub = await this.prisma.eventSubscription.findFirst({ where: { id, tenantId } });
    if (!sub) throw new NotFoundException('订阅不存在');
    if (dto.url && !dto.url.startsWith('https://')) throw new BadRequestException('订阅 URL 必须为 https');
    return this.prisma.eventSubscription.update({
      where: { id },
      data: {
        url: dto.url ?? sub.url,
        events: (dto.events ?? sub.events) as Prisma.InputJsonValue,
        enabled: dto.enabled ?? sub.enabled,
      },
    });
  }

  async removeSubscription(tenantId: string, id: string) {
    const sub = await this.prisma.eventSubscription.findFirst({ where: { id, tenantId } });
    if (!sub) throw new NotFoundException('订阅不存在');
    await this.prisma.eventSubscription.delete({ where: { id } });
    await this.audit(tenantId, 'openapi.subscription_removed', id);
    return { success: true };
  }

  deliveries(tenantId: string, limit = 50) {
    return this.prisma.openApiDelivery.findMany({ where: { tenantId }, orderBy: { createdAt: 'desc' }, take: limit });
  }

  // ---------- 只读数据出口（X-API-Key 鉴权后按租户隔离） ----------

  orders(tenantId: string, limit = 50) {
    return this.prisma.order.findMany({
      where: { tenantId },
      select: { id: true, orderNumber: true, externalOrderId: true, status: true, currency: true, totalSaleAmount: true, createdAt: true, updatedAt: true },
      orderBy: { createdAt: 'desc' },
      take: Math.min(limit, 200),
    });
  }

  purchaseOrders(tenantId: string, limit = 50) {
    return this.prisma.purchaseOrder.findMany({
      where: { tenantId },
      select: { id: true, status: true, supplierOrderNumber: true, orderId: true, supplierId: true, createdAt: true, updatedAt: true },
      orderBy: { createdAt: 'desc' },
      take: Math.min(limit, 200),
    });
  }

  private audit(tenantId: string, action: string, targetId: string) {
    return this.prisma.auditLog.create({
      data: { tenantId, action, resourceType: 'openapi', targetId },
    }).catch(() => undefined);
  }
}
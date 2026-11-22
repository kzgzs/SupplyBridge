// SupplyBridge (c) 2026 www.djkz.top | 开发者: 微信 XTZDDJ / QQ 248197309 / admin@djkz.top
import { ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { randomBytes } from 'node:crypto';
import { PrismaService } from '../prisma/prisma.service';

/** 第九十一阶段（内核先行）：操作风控——商城 API Key 一键轮换 + 审计 trail。
 *  轮换后旧 Key 立即失效（插件需更新凭据），全程审计留痕、不回显旧 Key。 */
@Injectable()
export class SecurityService {
  constructor(private readonly prisma: PrismaService) {}

  async rotateStoreApiKey(tenantId: string, storeId: string, actorId: string) {
    const store = await this.prisma.store.findFirst({ where: { id: storeId, tenantId } });
    if (!store) throw new NotFoundException('商城不存在');
    const apiKey = `sb_${randomBytes(24).toString('hex')}`;
    const rotatedAt = new Date();
    await this.prisma.store.update({ where: { id: storeId }, data: { apiKey, apiKeyRotatedAt: rotatedAt } });
    await this.prisma.auditLog.create({
      data: { tenantId, actorId, action: 'store.api_key_rotated', resourceType: 'store', targetId: storeId, metadata: { rotatedAt: rotatedAt.toISOString() } },
    });
    return { storeId, apiKey, rotatedAt, notice: '请立即在 WP 插件设置中更新专属 API 凭据，旧凭据已失效' };
  }

  async assertApiKeyFresh(tenantId: string, storeId: string, maxAgeDays = 90) {
    const store = await this.prisma.store.findFirst({ where: { id: storeId, tenantId } });
    if (!store) throw new NotFoundException('商城不存在');
    const rotated = store.apiKeyRotatedAt ?? store.createdAt;
    const ageDays = (Date.now() - rotated.getTime()) / 86400000;
    if (ageDays > maxAgeDays) throw new ForbiddenException(`API Key 已使用超过 ${maxAgeDays} 天，请轮换`);
    return { storeId, ageDays: Math.round(ageDays), fresh: true };
  }

  auditTrail(tenantId: string, limit = 50) {
    return this.prisma.auditLog.findMany({ where: { tenantId }, orderBy: { createdAt: 'desc' }, take: limit });
  }
}
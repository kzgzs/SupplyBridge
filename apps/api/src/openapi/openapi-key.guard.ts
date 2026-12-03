// SupplyBridge (c) 2026 www.djkz.top | 开发者: 微信 XTZDDJ / QQ 248197309 / admin@djkz.top
import { CanActivate, ExecutionContext, Injectable, UnauthorizedException } from '@nestjs/common';
import { createHash } from 'node:crypto';
import type { Request } from 'express';
import { PrismaService } from '../prisma/prisma.service';

export interface OpenApiRequest extends Request {
  openApiTenantId?: string;
  openApiKeyId?: string;
}

/** 第九十二阶段：开放 API Key 鉴权（X-API-Key）。
 *  只存 SHA-256 哈希，明文仅在创建时返回一次；吊销立即失效；失败关闭。 */
@Injectable()
export class OpenApiKeyGuard implements CanActivate {
  constructor(private readonly prisma: PrismaService) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const req = context.switchToHttp().getRequest<OpenApiRequest>();
    const raw = req.headers['x-api-key'];
    const key = Array.isArray(raw) ? raw[0] : raw;
    if (!key || !key.startsWith('sb_')) throw new UnauthorizedException('缺少或非法 X-API-Key');
    const keyHash = createHash('sha256').update(key, 'utf8').digest('hex');
    const record = await this.prisma.openApiKey.findUnique({ where: { keyHash } });
    if (!record || record.status !== 'ACTIVE') throw new UnauthorizedException('API Key 无效或已吊销');
    req.openApiTenantId = record.tenantId;
    req.openApiKeyId = record.id;
    await this.prisma.openApiKey.update({ where: { id: record.id }, data: { lastUsedAt: new Date() } }).catch(() => undefined);
    return true;
  }
}
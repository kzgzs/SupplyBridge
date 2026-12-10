// SupplyBridge (c) 2026 www.djkz.top | 开发者: 微信 XTZDDJ / QQ 248197309 / admin@djkz.top
import { BadRequestException, Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { decryptCredential, encryptCredential } from '../common/credential-crypto';
import { CustomSupplyChainConnector } from '../connectors/custom-supply-chain.connector';

export interface CustomChannelConfigDto {
  name: string;
  baseUrl: string;
  token?: string;
  enabled?: boolean;
}

@Injectable()
export class CustomChannelService {
  constructor(private readonly prisma: PrismaService) {}

  async getConfig(tenantId: string) {
    const cfg = await this.prisma.customChannelConfig.findUnique({ where: { tenantId } });
    if (!cfg) return { configured: false, name: '', baseUrl: '', hasToken: false, enabled: true };
    return { configured: true, name: cfg.name, baseUrl: cfg.baseUrl, hasToken: Boolean(cfg.tokenEnc), enabled: cfg.enabled };
  }

  async saveConfig(tenantId: string, dto: CustomChannelConfigDto, actorId: string) {
    const baseUrl = (dto.baseUrl || '').trim().replace(/\/+$/, '');
    if (!/^https?:\/\//i.test(baseUrl)) throw new BadRequestException('渠道地址必须以 http:// 或 https:// 开头');
    if (!dto.name?.trim()) throw new BadRequestException('请填写渠道名称');
    const existing = await this.prisma.customChannelConfig.findUnique({ where: { tenantId } });
    let tokenEnc = existing?.tokenEnc ?? null;
    if (dto.token && dto.token.trim()) tokenEnc = encryptCredential(dto.token.trim());
    const row = await this.prisma.customChannelConfig.upsert({
      where: { tenantId },
      update: { name: dto.name.trim(), baseUrl, tokenEnc, enabled: dto.enabled ?? existing?.enabled ?? true },
      create: { tenantId, name: dto.name.trim(), baseUrl, tokenEnc, enabled: dto.enabled ?? true },
    });
    await this.prisma.auditLog.create({
      data: { tenantId, actorId, action: 'channel.custom.config', resourceType: 'custom_channel', targetId: row.id },
    });
    return { configured: true, name: row.name, baseUrl: row.baseUrl, hasToken: Boolean(row.tokenEnc), enabled: row.enabled };
  }

  private async connector(tenantId: string): Promise<CustomSupplyChainConnector> {
    const cfg = await this.prisma.customChannelConfig.findUnique({ where: { tenantId } });
    if (!cfg) throw new BadRequestException('请先保存自定义渠道配置');
    let token: string | undefined;
    if (cfg.tokenEnc) token = decryptCredential(cfg.tokenEnc);
    return new CustomSupplyChainConnector({ baseUrl: cfg.baseUrl, token });
  }

  async test(tenantId: string) {
    const connector = await this.connector(tenantId);
    const result = await connector.testConnection();
    if (result.status === 'supported') return { ok: true, checkedAt: result.data.checkedAt };
    return { ok: false, error: 'error' in result ? result.error : '连接失败' };
  }

  /** 拉取自定义渠道商品目录，写入本租户供应商与供货商品（幂等 upsert）。 */
  async importProducts(tenantId: string, actorId: string) {
    const connector = await this.connector(tenantId);
    const cfg = await this.prisma.customChannelConfig.findUnique({ where: { tenantId } });
    if (!cfg) throw new BadRequestException('请先保存自定义渠道配置');
    const items: Array<{ supplierProductId: string; title: string; costPrice: string; currency: string; minOrderQty?: number }> = [];
    let cursor: string | undefined;
    for (let page = 0; page < 20; page++) {
      const result = await connector.listProducts({ cursor, pageSize: 100 });
      items.push(...result.items);
      if (!result.nextCursor || result.items.length === 0) break;
      cursor = result.nextCursor;
    }
    if (!items.length) throw new BadRequestException('渠道未返回任何商品，请检查对方 /api/v1/products 接口');

    const supplier = await this.prisma.supplier.upsert({
      where: { tenantId_code: { tenantId, code: 'CUSTOM' } },
      update: { name: cfg.name, channelType: 'CUSTOM', status: 'ACTIVE' },
      create: { tenantId, code: 'CUSTOM', name: cfg.name, channelType: 'CUSTOM' },
    });
    let count = 0;
    for (const item of items) {
      const price = Number(item.costPrice);
      if (!Number.isFinite(price) || price < 0) continue;
      await this.prisma.supplierProduct.upsert({
        where: { supplierId_externalProductId: { supplierId: supplier.id, externalProductId: item.supplierProductId } },
        update: { title: item.title, costPrice: new Prisma.Decimal(price), currency: item.currency, minOrderQty: item.minOrderQty ?? null, isActive: true },
        create: {
          tenantId,
          supplierId: supplier.id,
          externalProductId: item.supplierProductId,
          title: item.title,
          costPrice: new Prisma.Decimal(price),
          currency: item.currency,
          minOrderQty: item.minOrderQty ?? null,
        },
      });
      count++;
    }
    await this.prisma.auditLog.create({
      data: { tenantId, actorId, action: 'channel.custom.import', resourceType: 'supplier', targetId: supplier.id, metadata: { count } },
    });
    return { supplierId: supplier.id, imported: count };
  }
}
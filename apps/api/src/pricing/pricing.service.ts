// SupplyBridge (c) 2026 www.djkz.top | 开发者: 微信 XTZDDJ / QQ 248197309 / admin@djkz.top
import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { FreightService } from '../freight/freight.service';

const num = (v: Prisma.Decimal | null | undefined) => (v == null ? 0 : Number(v));
const round2 = (v: number) => Math.round(v * 100) / 100;

export interface SuggestDto {
  costPrice: string | number;
  targetMarginRate: string | number;
  weight?: number;
  orderAmount?: number;
  remote?: boolean;
  freightOverride?: string | number;
}

/** 第八十七阶段：智能定价。
 *  零售价 = (进货价 + 运费) / (1 - 目标毛利率)；支持单条/批量建议、写回映射、进货价漂移检测。 */
@Injectable()
export class PricingService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly freight: FreightService,
  ) {}

  async suggest(tenantId: string, dto: SuggestDto) {
    const cost = Number(dto.costPrice);
    const margin = Number(dto.targetMarginRate);
    if (!Number.isFinite(cost) || cost < 0) throw new BadRequestException('进货价不合法');
    if (!Number.isFinite(margin) || margin < 0 || margin >= 1) throw new BadRequestException('目标毛利率需在 [0,1) 区间');
    const freight =
      dto.freightOverride !== undefined ? Number(dto.freightOverride) : (await this.freight.estimate(tenantId, { weight: dto.weight, orderAmount: dto.orderAmount, remote: dto.remote })).freight;
    const retail = round2((cost + freight) / (1 - margin));
    return {
      costPrice: round2(cost),
      freight: round2(freight),
      targetMarginRate: margin,
      suggestedRetailPrice: retail,
      expectedProfit: round2(retail - cost - freight),
    };
  }

  private async loadMapping(tenantId: string, mappingId: string) {
    const m = await this.prisma.productMapping.findFirst({
      where: { id: mappingId, tenantId },
      include: { supplierProduct: true },
    });
    if (!m) throw new NotFoundException('映射不存在');
    return m;
  }

  async suggestForMapping(tenantId: string, mappingId: string, targetMarginRate: string | number, extra: Omit<SuggestDto, 'costPrice' | 'targetMarginRate'> = {}) {
    const m = await this.loadMapping(tenantId, mappingId);
    const result = await this.suggest(tenantId, { costPrice: num(m.supplierProduct.costPrice), targetMarginRate, ...extra });
    const updated = await this.prisma.productMapping.update({
      where: { id: mappingId },
      data: { targetMarginRate: new Prisma.Decimal(targetMarginRate), suggestedRetailPrice: new Prisma.Decimal(result.suggestedRetailPrice) },
    });
    return { ...result, mappingId, suggestedRetailPriceStored: num(updated.suggestedRetailPrice) };
  }

  async batchSuggest(tenantId: string, dto: { targetMarginRate: string | number; mappingIds?: string[]; weight?: number; remote?: boolean }) {
    const mappings = await this.prisma.productMapping.findMany({
      where: { tenantId, isEnabled: true, ...(dto.mappingIds?.length ? { id: { in: dto.mappingIds } } : {}) },
      include: { supplierProduct: true },
    });
    const out: Array<Record<string, unknown>> = [];
    for (const m of mappings) {
      const r = await this.suggest(tenantId, { costPrice: num(m.supplierProduct.costPrice), targetMarginRate: dto.targetMarginRate, weight: dto.weight, remote: dto.remote });
      await this.prisma.productMapping.update({
        where: { id: m.id },
        data: { targetMarginRate: new Prisma.Decimal(dto.targetMarginRate), suggestedRetailPrice: new Prisma.Decimal(r.suggestedRetailPrice) },
      });
      out.push({ mappingId: m.id, skuId: m.skuId, ...r });
    }
    return { updated: out.length, items: out };
  }

  /** 进货价漂移检测：当前进货价重算的建议价 vs 已存建议价，差异超阈值即提示调价/告警。 */
  async priceDrift(tenantId: string, tolerance = 0.01) {
    const mappings = await this.prisma.productMapping.findMany({
      where: { tenantId, suggestedRetailPrice: { not: null }, targetMarginRate: { not: null } },
      include: { supplierProduct: true },
    });
    const drift: Array<Record<string, unknown>> = [];
    for (const m of mappings) {
      const margin = num(m.targetMarginRate);
      if (margin >= 1) continue;
      const current = round2(num(m.supplierProduct.costPrice) / (1 - margin));
      const stored = num(m.suggestedRetailPrice);
      if (stored > 0 && Math.abs(current - stored) / stored > tolerance) {
        drift.push({ mappingId: m.id, skuId: m.skuId, storedSuggested: stored, currentSuggested: current, costPrice: num(m.supplierProduct.costPrice), direction: current > stored ? 'UP' : 'DOWN' });
      }
    }
    return { driftCount: drift.length, items: drift };
  }
}
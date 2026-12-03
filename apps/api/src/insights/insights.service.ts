// SupplyBridge (c) 2026 www.djkz.top | 开发者: 微信 XTZDDJ / QQ 248197309 / admin@djkz.top
import { Injectable } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';

const round2 = (v: number) => Math.round(v * 100) / 100;
const ON_TIME_HOURS = 48;

/** 第九十二阶段（提前落地内核）：供应商评分卡。
 *  指标：取消率、48h 准时发货率、平均发货时长、进货价变动次数；加权 0-100 分 + 等级。 */
@Injectable()
export class InsightsService {
  constructor(private readonly prisma: PrismaService) {}

  async supplierScorecard(tenantId: string) {
    const suppliers = await this.prisma.supplier.findMany({ where: { tenantId }, select: { id: true, name: true, code: true } });
    const out: Array<Record<string, unknown>> = [];
    for (const s of suppliers) {
      const pos = await this.prisma.purchaseOrder.findMany({
        where: { tenantId, supplierId: s.id },
        select: { status: true, frozenAt: true, shippedAt: true },
      });
      const total = pos.length;
      const cancelled = pos.filter((p) => p.status === 'CANCELLED' || p.status === 'REJECTED').length;
      const shipped = pos.filter((p) => p.shippedAt && p.frozenAt);
      const hours = shipped.map((p) => (p.shippedAt!.getTime() - p.frozenAt!.getTime()) / 3600000);
      const onTime = hours.filter((h) => h <= ON_TIME_HOURS).length;
      const avgShipHours = hours.length ? round2(hours.reduce((a, b) => a + b, 0) / hours.length) : 0;
      const priceChanges = await this.prisma.priceHistory.count({ where: { supplierProduct: { tenantId, supplierId: s.id } } });
      const cancelledRate = total ? cancelled / total : 0;
      const onTimeRate = shipped.length ? onTime / shipped.length : 1;
      let score = 100;
      score -= cancelledRate * 40;
      score -= (1 - onTimeRate) * 30;
      score -= Math.max(0, avgShipHours - 24) / 24 * 15;
      score -= Math.min(priceChanges, 10) * 1.5;
      score = Math.max(0, Math.min(100, round2(score)));
      const grade = score >= 85 ? 'A' : score >= 70 ? 'B' : score >= 50 ? 'C' : 'D';
      out.push({
        supplierId: s.id, name: s.name, code: s.code,
        purchaseCount: total, cancelledRate: round2(cancelledRate), onTimeShipRate: round2(onTimeRate),
        avgShipHours, priceChangeCount: priceChanges, score, grade,
      });
    }
    return out.sort((a, b) => (b.score as number) - (a.score as number));
  }

  /** 第九十二阶段：评分联动铺货优先级。供货商品按所属供应商评分降序排列，
   *  同分按进货价升序；评分/等级随行返回，供铺货界面直接消费。 */
  async listingPriority(tenantId: string) {
    const scores = await this.supplierScorecard(tenantId);
    const byId = new Map(scores.map((s) => [s.supplierId as string, s]));
    const products = await this.prisma.supplierProduct.findMany({
      where: { tenantId, isActive: true },
      select: { id: true, title: true, supplierId: true, costPrice: true, currency: true },
    });
    return products
      .map((p) => {
        const s = byId.get(p.supplierId);
        return {
          supplierProductId: p.id,
          title: p.title,
          supplierId: p.supplierId,
          supplierName: s?.name ?? null,
          costPrice: p.costPrice,
          currency: p.currency,
          supplierScore: (s?.score as number | undefined) ?? 0,
          supplierGrade: (s?.grade as string | undefined) ?? 'D',
        };
      })
      .sort((a, b) => b.supplierScore - a.supplierScore || Number(a.costPrice) - Number(b.costPrice));
  }
}
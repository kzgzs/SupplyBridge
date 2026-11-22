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
}
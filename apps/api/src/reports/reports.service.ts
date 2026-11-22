// SupplyBridge (c) 2026 www.djkz.top | 开发者: 微信 XTZDDJ / QQ 248197309 / admin@djkz.top
import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';

const num = (v: Prisma.Decimal | null | undefined) => (v == null ? 0 : Number(v));
const round2 = (v: number) => Math.round(v * 100) / 100;

export interface RangeDto {
  from?: string;
  to?: string;
}

/** 第八十六阶段：利润报表 + 数据导出。
 *  口径：销售额=订单 totalSaleAmount（排除取消）；成本=对应采购单 totalCost（排除取消）；
 *  毛利=销售-成本；退款损耗=已完成售后 refundAmount；净利=毛利-退款。运费可选叠加。 */
@Injectable()
export class ReportsService {
  constructor(private readonly prisma: PrismaService) {}

  private range(dto: RangeDto) {
    const to = dto.to ? new Date(dto.to) : new Date();
    const from = dto.from ? new Date(dto.from) : new Date(to.getTime() - 30 * 24 * 60 * 60 * 1000);
    return { from, to };
  }

  private async load(tenantId: string, dto: RangeDto) {
    const { from, to } = this.range(dto);
    const orders = await this.prisma.order.findMany({
      where: { tenantId, createdAt: { gte: from, lt: to }, status: { not: 'CANCELLED' } },
      select: { id: true, storeId: true, totalSaleAmount: true, createdAt: true, currency: true },
    });
    const orderIds = orders.map((o) => o.id);
    const pos = orderIds.length
      ? await this.prisma.purchaseOrder.findMany({
          where: { tenantId, orderId: { in: orderIds }, status: { not: 'CANCELLED' } },
          select: { orderId: true, totalCost: true },
        })
      : [];
    const refunds = await this.prisma.afterSalesCase.findMany({
      where: { tenantId, createdAt: { gte: from, lt: to }, status: 'COMPLETED' },
      select: { refundAmount: true },
    });
    return { from, to, orders, pos, refunds };
  }

  async summary(tenantId: string, dto: RangeDto) {
    const { from, to, orders, pos, refunds } = await this.load(tenantId, dto);
    const sale = round2(orders.reduce((s, o) => s + num(o.totalSaleAmount), 0));
    const cost = round2(pos.reduce((s, p) => s + num(p.totalCost), 0));
    const refund = round2(refunds.reduce((s, r) => s + num(r.refundAmount), 0));
    const gross = round2(sale - cost);
    return {
      from, to,
      orderCount: orders.length,
      saleTotal: sale,
      costTotal: cost,
      grossProfit: gross,
      marginRate: sale > 0 ? round2((gross / sale) * 100) / 100 : 0,
      refundTotal: refund,
      netProfit: round2(gross - refund),
    };
  }

  async byStore(tenantId: string, dto: RangeDto) {
    const { orders, pos } = await this.load(tenantId, dto);
    const costByOrder = new Map<string, number>();
    for (const p of pos) costByOrder.set(p.orderId, (costByOrder.get(p.orderId) ?? 0) + num(p.totalCost));
    const map = new Map<string, { storeId: string; orderCount: number; sale: number; cost: number }>();
    for (const o of orders) {
      const e = map.get(o.storeId) ?? { storeId: o.storeId, orderCount: 0, sale: 0, cost: 0 };
      e.orderCount += 1;
      e.sale += num(o.totalSaleAmount);
      e.cost += costByOrder.get(o.id) ?? 0;
      map.set(o.storeId, e);
    }
    return [...map.values()].map((e) => ({ ...e, sale: round2(e.sale), cost: round2(e.cost), grossProfit: round2(e.sale - e.cost) }));
  }

  async byProduct(tenantId: string, dto: RangeDto) {
    const { from, to } = this.range(dto);
    const items = await this.prisma.orderItem.findMany({
      where: { tenantId, order: { createdAt: { gte: from, lt: to }, status: { not: 'CANCELLED' } } },
      select: { id: true, skuId: true, quantity: true, lineTotal: true, titleSnapshot: true },
    });
    const itemIds = items.map((i) => i.id);
    const poItems = itemIds.length
      ? await this.prisma.purchaseOrderItem.findMany({
          where: { tenantId, orderItemId: { in: itemIds }, purchaseOrder: { status: { not: 'CANCELLED' } } },
          select: { orderItemId: true, lineCost: true },
        })
      : [];
    const costByItem = new Map<string, number>();
    for (const p of poItems) costByItem.set(p.orderItemId, (costByItem.get(p.orderItemId) ?? 0) + num(p.lineCost));
    const map = new Map<string, { skuId: string; title: string; quantity: number; sale: number; cost: number }>();
    for (const i of items) {
      const e = map.get(i.skuId) ?? { skuId: i.skuId, title: i.titleSnapshot, quantity: 0, sale: 0, cost: 0 };
      e.quantity += i.quantity;
      e.sale += num(i.lineTotal);
      e.cost += costByItem.get(i.id) ?? 0;
      map.set(i.skuId, e);
    }
    return [...map.values()]
      .map((e) => ({ ...e, sale: round2(e.sale), cost: round2(e.cost), grossProfit: round2(e.sale - e.cost) }))
      .sort((a, b) => b.grossProfit - a.grossProfit);
  }

  async timeseries(tenantId: string, dto: RangeDto) {
    const { orders, pos } = await this.load(tenantId, dto);
    const costByOrder = new Map<string, number>();
    for (const p of pos) costByOrder.set(p.orderId, (costByOrder.get(p.orderId) ?? 0) + num(p.totalCost));
    const map = new Map<string, { date: string; orderCount: number; sale: number; cost: number }>();
    for (const o of orders) {
      const day = o.createdAt.toISOString().slice(0, 10);
      const e = map.get(day) ?? { date: day, orderCount: 0, sale: 0, cost: 0 };
      e.orderCount += 1;
      e.sale += num(o.totalSaleAmount);
      e.cost += costByOrder.get(o.id) ?? 0;
      map.set(day, e);
    }
    return [...map.values()]
      .sort((a, b) => a.date.localeCompare(b.date))
      .map((e) => ({ ...e, sale: round2(e.sale), cost: round2(e.cost), grossProfit: round2(e.sale - e.cost) }));
  }

  /** CSV 导出（订单 / 商品利润）。返回 text/csv 字符串。 */
  async exportCsv(tenantId: string, type: 'orders' | 'products', dto: RangeDto) {
    const esc = (v: unknown) => `"${String(v ?? '').replace(/"/g, '""')}"`;
    if (type === 'products') {
      const rows = await this.byProduct(tenantId, dto);
      const head = ['skuId', 'title', 'quantity', 'sale', 'cost', 'grossProfit'];
      return [head.join(','), ...rows.map((r) => [r.skuId, r.title, r.quantity, r.sale, r.cost, r.grossProfit].map(esc).join(','))].join('\n');
    }
    const { from, to } = this.range(dto);
    const orders = await this.prisma.order.findMany({
      where: { tenantId, createdAt: { gte: from, lt: to } },
      select: { id: true, externalOrderId: true, orderNumber: true, status: true, currency: true, totalSaleAmount: true, createdAt: true },
      orderBy: { createdAt: 'asc' },
    });
    const head = ['orderId', 'externalOrderId', 'orderNumber', 'status', 'currency', 'totalSaleAmount', 'createdAt'];
    return [head.join(','), ...orders.map((o) => [o.id, o.externalOrderId, o.orderNumber, o.status, o.currency, num(o.totalSaleAmount), o.createdAt.toISOString()].map(esc).join(','))].join('\n');
  }
}
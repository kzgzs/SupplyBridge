// SupplyBridge (c) 2026 www.djkz.top | 开发者: 微信 XTZDDJ / QQ 248197309 / admin@djkz.top
import { Inject, Injectable, NotFoundException, Optional } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';

export const TRACKING_PROVIDER = 'TRACKING_PROVIDER';

export interface TrackingPoint {
  status: 'INFO' | 'IN_TRANSIT' | 'OUT_FOR_DELIVERY' | 'DELIVERED' | 'EXCEPTION' | 'RETURNED';
  description: string;
  location?: string;
  occurredAt: Date;
}
export interface TrackingProvider {
  fetch(carrier: string, trackingNumber: string, shippedAt: Date | null): Promise<TrackingPoint[]>;
}

/** 默认模拟轨迹 provider：按运单号确定性生成 4 段轨迹，离线可测。
 *  真实快递查询（快递100/17TRACK）在 LOGISTICS_LIVE=1 时由外部 provider 注入。 */
export class MockTrackingProvider implements TrackingProvider {
  async fetch(carrier: string, trackingNumber: string, shippedAt: Date | null): Promise<TrackingPoint[]> {
    const base = shippedAt ?? new Date();
    const h = (n: number) => new Date(base.getTime() + n * 3600 * 1000);
    return [
      { status: 'INFO', description: `${carrier} 已揽收（${trackingNumber}）`, occurredAt: h(0) },
      { status: 'IN_TRANSIT', description: '运输中，到达分拨中心', location: '分拨中心', occurredAt: h(12) },
      { status: 'OUT_FOR_DELIVERY', description: '派送中', location: '目的地网点', occurredAt: h(36) },
      { status: 'DELIVERED', description: '已签收', occurredAt: h(48) },
    ];
  }
}

/** 第八十八阶段：物流轨迹聚合。刷新运单轨迹并落库（幂等去重），供站长/顾客查看。 */
@Injectable()
export class LogisticsService {
  private readonly provider: TrackingProvider;
  constructor(
    private readonly prisma: PrismaService,
    @Optional() @Inject(TRACKING_PROVIDER) provider?: TrackingProvider,
  ) {
    this.provider = provider ?? new MockTrackingProvider();
  }

  private async loadShipment(tenantId: string, shipmentId: string) {
    const s = await this.prisma.shipment.findFirst({ where: { id: shipmentId, tenantId } });
    if (!s) throw new NotFoundException('运单不存在');
    return s;
  }

  async list(tenantId: string, shipmentId: string) {
    await this.loadShipment(tenantId, shipmentId);
    return this.prisma.trackingEvent.findMany({ where: { tenantId, shipmentId }, orderBy: { occurredAt: 'asc' } });
  }

  async refresh(tenantId: string, shipmentId: string) {
    const s = await this.loadShipment(tenantId, shipmentId);
    const points = await this.provider.fetch(s.carrier, s.trackingNumber, s.shippedAt);
    let inserted = 0;
    for (const p of points) {
      const dup = await this.prisma.trackingEvent.findFirst({
        where: { tenantId, shipmentId, status: p.status, occurredAt: p.occurredAt, description: p.description },
      });
      if (dup) continue;
      await this.prisma.trackingEvent.create({
        data: { tenantId, shipmentId, status: p.status, description: p.description, location: p.location ?? null, occurredAt: p.occurredAt },
      });
      inserted += 1;
    }
    const latest = points[points.length - 1];
    if (latest?.status === 'DELIVERED' && !s.deliveredAt) {
      await this.prisma.shipment.update({ where: { id: shipmentId }, data: { status: 'DELIVERED', deliveredAt: latest.occurredAt } });
    }
    const events = await this.list(tenantId, shipmentId);
    return { inserted, total: events.length, events };
  }
}
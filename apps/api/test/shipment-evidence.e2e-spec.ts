// SupplyBridge (c) 2026 www.djkz.top | 开发者: 微信 XTZDDJ / QQ 248197309 / admin@djkz.top
// REBUILT (Route B) — 依据 inventory/shipment-evidence.service.ts + inventory-alert.service.ts（镜像原件）。原文件事故清零。
// 验证物流凭证检查（缺记录/缺承运商/缺运单号/有效凭证）与租户扫描告警开启/解决、凭证描述。
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PrismaClient, Prisma } from '@prisma/client';
import { randomBytes } from 'node:crypto';
import { ShipmentEvidenceService } from '../src/inventory/shipment-evidence.service';
import { InventoryAlertService } from '../src/inventory/inventory-alert.service';

const prisma = new PrismaClient();
const D = (v: string) => new Prisma.Decimal(v);
const suffix = `${Date.now()}-${randomBytes(2).toString('hex')}`;
const svc = new ShipmentEvidenceService(prisma as never, new InventoryAlertService(prisma as never));
const ids: Record<string, string> = {};

beforeAll(async () => {
  const tenant = await prisma.tenant.create({ data: { name: `ShipEv-${suffix}`, status: 'ACTIVE' } });
  ids.tenantId = tenant.id;
  const store = await prisma.store.create({ data: { tenantId: tenant.id, platform: 'WOOCOMMERCE', externalId: `st-${suffix}`, name: '商城', webhookSecret: 's' } });
  const supplier = await prisma.supplier.create({ data: { tenantId: tenant.id, code: `sup-${suffix}`, name: '供应商' } });
  const order = await prisma.order.create({ data: { tenantId: tenant.id, storeId: store.id, externalOrderId: `o-${suffix}`, status: 'PAID' } });
  const po = await prisma.purchaseOrder.create({ data: { tenantId: tenant.id, orderId: order.id, supplierId: supplier.id, status: 'SHIPPED', totalCost: D('70'), frozenAt: new Date() } });
  ids.purchaseOrderId = po.id;
});
afterAll(async () => {
  const t = ids.tenantId;
  await prisma.inventoryAlert.deleteMany({ where: { tenantId: t } });
  await prisma.shipment.deleteMany({ where: { tenantId: t } });
  await prisma.purchaseOrder.deleteMany({ where: { tenantId: t } });
  await prisma.order.deleteMany({ where: { tenantId: t } });
  await prisma.supplier.deleteMany({ where: { tenantId: t } });
  await prisma.store.deleteMany({ where: { tenantId: t } });
  await prisma.tenant.deleteMany({ where: { id: t } });
  await prisma.$disconnect();
});

describe('物流凭证检查（纯逻辑）', () => {
  it('SHIPPED 无物流记录 -> CRITICAL 缺记录', () => {
    const ev = svc.inspectPurchaseOrder({ id: 'po', status: 'SHIPPED', shipments: [] });
    expect(ev.hasShipment).toBe(false);
    expect(ev.problems.some((p) => p.code === 'SHIPMENT_MISSING_FOR_SHIPPED' && p.severity === 'CRITICAL')).toBe(true);
  });
  it('RECEIVED 无物流记录 -> WARNING 缺记录', () => {
    const ev = svc.inspectPurchaseOrder({ id: 'po', status: 'RECEIVED', shipments: [] });
    expect(ev.problems.some((p) => p.code === 'SHIPMENT_MISSING_FOR_RECEIVED' && p.severity === 'WARNING')).toBe(true);
  });
  it('缺承运商与运单号分别告警', () => {
    const ev = svc.inspectPurchaseOrder({ id: 'po', status: 'SHIPPED', shipments: [{ id: 's1', carrier: '', trackingNumber: '', status: 'SHIPPED', shippedAt: null }] });
    expect(ev.problems.some((p) => p.code === 'SHIPMENT_CARRIER_MISSING')).toBe(true);
    expect(ev.problems.some((p) => p.code === 'SHIPMENT_TRACKING_MISSING')).toBe(true);
    expect(ev.hasValidShipment).toBe(false);
  });
  it('完整有效物流 -> hasValidShipment 且无问题', () => {
    const ev = svc.inspectPurchaseOrder({ id: 'po', status: 'SHIPPED', shipments: [{ id: 's1', carrier: '顺丰', trackingNumber: 'SF123', status: 'SHIPPED', shippedAt: new Date() }] });
    expect(ev.hasValidShipment).toBe(true);
    expect(ev.problems.length).toBe(0);
  });
  it('PENDING 无物流不告警', () => {
    const ev = svc.inspectPurchaseOrder({ id: 'po', status: 'PENDING_ACCEPTANCE', shipments: [] });
    expect(ev.problems.length).toBe(0);
  });
});

describe('物流凭证扫描（实库）', () => {
  it('SHIPPED 缺物流扫描开启告警', async () => {
    const result = await svc.scanTenant(ids.tenantId);
    expect(result.scanned).toBeGreaterThanOrEqual(1);
    expect(result.opened).toBeGreaterThanOrEqual(1);
    const alert = await prisma.inventoryAlert.findFirst({ where: { tenantId: ids.tenantId, targetId: ids.purchaseOrderId, type: 'shipment.missing_for_shipped' } });
    expect(alert!.status).toBe('OPEN');
  });
  it('补录有效物流后再次扫描解决告警', async () => {
    await prisma.shipment.create({ data: { tenantId: ids.tenantId, purchaseOrderId: ids.purchaseOrderId, carrier: '顺丰', trackingNumber: `SF-${suffix}`, status: 'SHIPPED', shippedAt: new Date() } });
    const result = await svc.scanTenant(ids.tenantId);
    expect(result.resolved).toBeGreaterThanOrEqual(1);
    const alert = await prisma.inventoryAlert.findFirst({ where: { tenantId: ids.tenantId, targetId: ids.purchaseOrderId, type: 'shipment.missing_for_shipped' } });
    expect(alert!.status).toBe('RESOLVED');
  });
  it('describeForPurchaseOrder 返回有效凭证且无活跃告警', async () => {
    const ev = await svc.describeForPurchaseOrder(ids.tenantId, ids.purchaseOrderId);
    expect(ev.hasValidShipment).toBe(true);
    expect(ev.activeAlerts.length).toBe(0);
  });
});

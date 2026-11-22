// SupplyBridge (c) 2026 www.djkz.top | 开发者: 微信 XTZDDJ / QQ 248197309 / admin@djkz.top
// REBUILT (Route B) — 依据 inventory/inventory-maintenance.service.ts（镜像原件，第6阶段）。原文件事故清零。
// 桩告警 + 实库验证预留 TTL 过期扫描（提交/终态/活跃任务保留）与库存对账异常检测、幂等指纹。
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PrismaClient, Prisma } from '@prisma/client';
import { randomBytes } from 'node:crypto';
import { InventoryMaintenanceService } from '../src/inventory/inventory-maintenance.service';
import { InventoryReservationService } from '../src/inventory/inventory-reservation.service';

const prisma = new PrismaClient();
const D = (v: string) => new Prisma.Decimal(v);
const suffix = `${Date.now()}-${randomBytes(2).toString('hex')}`;
const alerts = { raise: async () => {}, resolve: async () => {} } as never;
const svc = new InventoryMaintenanceService(prisma as never, new InventoryReservationService(), alerts);
const ids: Record<string, string> = {};
const TTL = 15 * 60 * 1000;

async function makeReservation(opts: { createdAt?: Date; submittedAt?: Date | null; purchaseOrderId?: string | null; status?: string } = {}) {
  return prisma.inventoryReservation.create({
    data: {
      tenantId: ids.tenantId, supplierProductId: ids.supplierProductId, skuId: ids.skuId,
      orderId: ids.orderId, orderItemId: ids.orderItemId, quantity: 2,
      status: (opts.status ?? 'PENDING') as never, idempotencyKey: randomBytes(10).toString('hex'),
      createdAt: opts.createdAt ?? new Date(), submittedAt: opts.submittedAt ?? null,
      purchaseOrderId: opts.purchaseOrderId ?? null,
    },
  });
}

beforeAll(async () => {
  const tenant = await prisma.tenant.create({ data: { name: `InvMaint-${suffix}`, status: 'ACTIVE' } });
  ids.tenantId = tenant.id;
  const store = await prisma.store.create({ data: { tenantId: tenant.id, platform: 'WOOCOMMERCE', externalId: `st-${suffix}`, name: '商城', webhookSecret: 's' } });
  const supplier = await prisma.supplier.create({ data: { tenantId: tenant.id, code: `sup-${suffix}`, name: '供应商' } });
  ids.supplierId = supplier.id;
  const sp = await prisma.supplierProduct.create({ data: { tenantId: tenant.id, supplierId: supplier.id, externalProductId: `sp-${suffix}`, title: '供货', costPrice: D('35'), currency: 'CNY' } });
  ids.supplierProductId = sp.id;
  const product = await prisma.product.create({ data: { tenantId: tenant.id, storeId: store.id, externalId: `p-${suffix}`, title: '商品', skus: { create: { tenantId: tenant.id, externalSku: `sku-${suffix}` } } }, include: { skus: true } });
  ids.skuId = product.skus[0].id;
  const order = await prisma.order.create({ data: { tenantId: tenant.id, storeId: store.id, externalOrderId: `o-${suffix}`, status: 'PAID' } });
  ids.orderId = order.id;
  const item = await prisma.orderItem.create({ data: { tenantId: tenant.id, orderId: order.id, skuId: ids.skuId, quantity: 2, salePrice: D('50'), titleSnapshot: '快照', lineTotal: D('100') } });
  ids.orderItemId = item.id;
});

afterAll(async () => {
  const t = ids.tenantId;
  await prisma.inventoryReconciliationIssue.deleteMany({ where: { tenantId: t } });
  await prisma.inventoryMovement.deleteMany({ where: { tenantId: t } });
  await prisma.inventoryReservation.deleteMany({ where: { tenantId: t } });
  await prisma.outboxTask.deleteMany({ where: { tenantId: t } });
  await prisma.purchaseOrder.deleteMany({ where: { tenantId: t } });
  await prisma.orderItem.deleteMany({ where: { tenantId: t } });
  await prisma.order.deleteMany({ where: { tenantId: t } });
  await prisma.inventorySnapshot.deleteMany({ where: { tenantId: t } });
  await prisma.productSku.deleteMany({ where: { tenantId: t } });
  await prisma.product.deleteMany({ where: { tenantId: t } });
  await prisma.supplierProduct.deleteMany({ where: { tenantId: t } });
  await prisma.supplier.deleteMany({ where: { tenantId: t } });
  await prisma.store.deleteMany({ where: { tenantId: t } });
  await prisma.tenant.deleteMany({ where: { id: t } });
  await prisma.$disconnect();
});

describe('第6阶段 库存维护', () => {
  it('超 TTL 未提交未链接预留被扫描过期', async () => {
    const r = await makeReservation({ createdAt: new Date(Date.now() - 20 * 60 * 1000) });
    const result = await svc.scanExpirations({ tenantId: ids.tenantId, reservationTtlMs: TTL });
    expect(result.expired).toBeGreaterThanOrEqual(1);
    const refreshed = await prisma.inventoryReservation.findUnique({ where: { id: r.id } });
    expect(refreshed!.status).toBe('EXPIRED');
  });

  it('已提交预留不被过期扫描', async () => {
    const r = await makeReservation({ createdAt: new Date(Date.now() - 20 * 60 * 1000), submittedAt: new Date() });
    await svc.scanExpirations({ tenantId: ids.tenantId, reservationTtlMs: TTL });
    const refreshed = await prisma.inventoryReservation.findUnique({ where: { id: r.id } });
    expect(refreshed!.status).toBe('PENDING');
  });

  it('链接到 ACCEPTED 采购单的预留被保留', async () => {
    const po = await prisma.purchaseOrder.create({ data: { tenantId: ids.tenantId, orderId: ids.orderId, supplierId: ids.supplierId, status: 'ACCEPTED', totalCost: D('70'), frozenAt: new Date() } });
    const r = await makeReservation({ createdAt: new Date(Date.now() - 20 * 60 * 1000), purchaseOrderId: po.id });
    const result = await svc.scanExpirations({ tenantId: ids.tenantId, reservationTtlMs: TTL });
    expect(result.retained).toBeGreaterThanOrEqual(1);
    const refreshed = await prisma.inventoryReservation.findUnique({ where: { id: r.id } });
    expect(refreshed!.status).toBe('PENDING');
  });

  it('对账：缺快照的活跃供货商品开启 SNAPSHOT_MISSING', async () => {
    const result = await svc.reconcile({ tenantId: ids.tenantId });
    expect(result.opened).toBeGreaterThanOrEqual(1);
    const issue = await prisma.inventoryReconciliationIssue.findFirst({ where: { tenantId: ids.tenantId, type: 'SNAPSHOT_MISSING', supplierProductId: ids.supplierProductId } });
    expect(issue).toBeTruthy();
    expect(issue!.status).toBe('OPEN');
  });

  it('对账幂等：相同指纹再次运行不重复开启', async () => {
    const before = await prisma.inventoryReconciliationIssue.count({ where: { tenantId: ids.tenantId, type: 'SNAPSHOT_MISSING' } });
    await svc.reconcile({ tenantId: ids.tenantId });
    const after = await prisma.inventoryReconciliationIssue.count({ where: { tenantId: ids.tenantId, type: 'SNAPSHOT_MISSING' } });
    expect(after).toBe(before);
  });

  it('对账：陈旧快照开启 SNAPSHOT_STALE，条件消除后解决', async () => {
    await prisma.inventorySnapshot.create({ data: { tenantId: ids.tenantId, supplierProductId: ids.supplierProductId, quantity: 100, trustStatus: 'TRUSTED', source: 'mock', observedAt: new Date(Date.now() - 5 * 60 * 60 * 1000) } });
    await svc.reconcile({ tenantId: ids.tenantId });
    const stale = await prisma.inventoryReconciliationIssue.findFirst({ where: { tenantId: ids.tenantId, type: 'SNAPSHOT_STALE' } });
    expect(stale!.status).toBe('OPEN');
    // 刷新快照后陈旧问题应被解决
    await prisma.inventorySnapshot.create({ data: { tenantId: ids.tenantId, supplierProductId: ids.supplierProductId, quantity: 100, trustStatus: 'TRUSTED', source: 'mock', observedAt: new Date() } });
    await svc.reconcile({ tenantId: ids.tenantId });
    const resolved = await prisma.inventoryReconciliationIssue.findFirst({ where: { tenantId: ids.tenantId, type: 'SNAPSHOT_STALE' } });
    expect(resolved!.status).toBe('RESOLVED');
  });
});

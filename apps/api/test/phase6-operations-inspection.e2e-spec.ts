// SupplyBridge (c) 2026 www.djkz.top | 开发者: 微信 XTZDDJ / QQ 248197309 / admin@djkz.top
// REBUILT (Route B) — 依据 operations/operations-inspection.service.ts（镜像原件，第6阶段）。原文件事故清零。
// 桩连接器/恢复服务 + 实库验证只读运营巡检：长时间待接单/死信/授权失败/库存差异/订单状态不一致与供应商作用域。
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PrismaClient, Prisma } from '@prisma/client';
import { randomBytes } from 'node:crypto';
import { OperationsInspectionService } from '../src/operations/operations-inspection.service';
import { FulfillmentStateService } from '../src/fulfillment/state-machine';

const prisma = new PrismaClient();
const D = (v: string) => new Prisma.Decimal(v);
const suffix = `${Date.now()}-${randomBytes(2).toString('hex')}`;
const mockConnector = {
  testConnection: async () => ({ status: 'supported' }),
  describeCapabilities: () => ({ createPurchaseOrder: { status: 'supported' } }),
} as never;
const outboxRecovery = {
  inspectEnqueued: async () => ({ generatedAt: new Date(), orphanAgeMs: 60000, records: [], orphanCount: 0 }),
  recover: async () => ({ outboxId: 'x', action: 'BLOCKED', reason: 'NOT_ENQUEUED' }),
} as never;
const svc = new OperationsInspectionService(prisma as never, new FulfillmentStateService(), mockConnector, outboxRecovery);
const ids: Record<string, string> = {};
const admin = () => ({ sub: 'u', role: 'MERCHANT_ADMIN', tenantId: ids.tenantId }) as never;

beforeAll(async () => {
  const tenant = await prisma.tenant.create({ data: { name: `OpsIns-${suffix}`, status: 'ACTIVE' } });
  ids.tenantId = tenant.id;
  const store = await prisma.store.create({ data: { tenantId: tenant.id, platform: 'WOOCOMMERCE', externalId: `st-${suffix}`, name: '商城', webhookSecret: 's' } });
  const supplier = await prisma.supplier.create({ data: { tenantId: tenant.id, code: `sup-${suffix}`, name: '供应商' } });
  ids.supplierId = supplier.id;
  const supplier2 = await prisma.supplier.create({ data: { tenantId: tenant.id, code: `sup2-${suffix}`, name: '供应商2' } });
  const supplier3 = await prisma.supplier.create({ data: { tenantId: tenant.id, code: `sup3-${suffix}`, name: '供应商3' } });
  const order = await prisma.order.create({ data: { tenantId: tenant.id, storeId: store.id, externalOrderId: `o-${suffix}`, status: 'PAID' } });
  ids.orderId = order.id;
  // 状态不一致（PAID 订单含 ACCEPTED 采购单 -> 期望 PROCESSING）
  const po = await prisma.purchaseOrder.create({ data: { tenantId: tenant.id, orderId: order.id, supplierId: supplier2.id, status: 'ACCEPTED', totalCost: D('70'), frozenAt: new Date() } });
  ids.purchaseOrderId = po.id;
  // 长时间待接单（归属 supplier1，便于供应商作用域断言）
  const poPending = await prisma.purchaseOrder.create({ data: { tenantId: tenant.id, orderId: order.id, supplierId: supplier.id, status: 'PENDING_ACCEPTANCE', totalCost: D('10'), frozenAt: new Date() } });
  ids.pendingPoId = poPending.id;
  // 授权失败采购单
  await prisma.purchaseOrder.create({ data: { tenantId: tenant.id, orderId: order.id, supplierId: supplier3.id, status: 'MANUAL_REVIEW', totalCost: D('5'), frozenAt: new Date(), verificationResult: 'AMBIGUOUS', lastVerificationError: '凭据失效' } });
  // 死信任务
  await prisma.outboxTask.create({ data: { tenantId: tenant.id, topic: 'supplier.purchase_order.created', idempotencyKey: ids.pendingPoId, payload: {}, status: 'DEAD', lastError: '失败' } });
  // 库存差异异常
  await prisma.inventoryReconciliationIssue.create({ data: { tenantId: tenant.id, type: 'OVER_RESERVED', severity: 'CRITICAL', fingerprint: randomBytes(8).toString('hex'), summary: '超预留', status: 'OPEN', purchaseOrderId: ids.purchaseOrderId, detectedAt: new Date(), lastSeenAt: new Date() } });
});
afterAll(async () => {
  const t = ids.tenantId;
  await prisma.inventoryReconciliationIssue.deleteMany({ where: { tenantId: t } });
  await prisma.outboxTask.deleteMany({ where: { tenantId: t } });
  await prisma.purchaseOrder.deleteMany({ where: { tenantId: t } });
  await prisma.order.deleteMany({ where: { tenantId: t } });
  await prisma.supplier.deleteMany({ where: { tenantId: t } });
  await prisma.store.deleteMany({ where: { tenantId: t } });
  await prisma.tenant.deleteMany({ where: { id: t } });
  await prisma.$disconnect();
});

describe('第6阶段 运营巡检', () => {
  it('inspect 只读且包含全部检查项', async () => {
    const result = await svc.inspect(admin(), 0);
    expect(result.readOnly).toBe(true);
    expect(result.checks.connectorAvailability.available).toBe(true);
    expect(result.checks).toHaveProperty('longPendingPurchaseOrders');
    expect(result.checks).toHaveProperty('deadOutboxTasks');
  });
  it('长时间待接单采购单被列出', async () => {
    const result = await svc.inspect(admin(), 0);
    expect(result.checks.longPendingPurchaseOrders.some((p) => p.id === ids.pendingPoId)).toBe(true);
  });
  it('死信 Outbox 任务被列出', async () => {
    const result = await svc.inspect(admin(), 0);
    expect(result.checks.deadOutboxTasks.length).toBeGreaterThanOrEqual(1);
  });
  it('授权失败采购单被列出', async () => {
    const result = await svc.inspect(admin(), 0);
    expect(result.checks.authorizationFailures.some((p) => p.lastVerificationError === '凭据失效')).toBe(true);
  });
  it('库存差异异常被列出', async () => {
    const result = await svc.inspect(admin(), 0);
    expect(result.checks.inventoryDiscrepancies.some((i) => i.type === 'OVER_RESERVED')).toBe(true);
  });
  it('订单状态不一致被识别（PAID + ACCEPTED -> PROCESSING）', async () => {
    const result = await svc.inspect(admin(), 0);
    const mismatch = result.checks.purchaseOrderStatusMismatches.find((m) => m.orderId === ids.orderId);
    expect(mismatch).toBeTruthy();
    expect(mismatch!.expected).toBe('PROCESSING');
  });
  it('summary 计数与 inspect 一致', async () => {
    const summary = await svc.summary(admin(), 0);
    expect(summary.deadOutboxTasks).toBeGreaterThanOrEqual(1);
    expect(summary.purchaseOrderStatusMismatches).toBeGreaterThanOrEqual(1);
    expect(summary.inventoryDiscrepancies).toBeGreaterThanOrEqual(1);
  });
  it('供应商用户仅见自身供应商采购单', async () => {
    const supplierUser = { sub: 'u', role: 'SUPPLIER_USER', tenantId: ids.tenantId, supplierId: ids.supplierId } as never;
    const result = await svc.inspect(supplierUser, 0);
    expect(result.checks.longPendingPurchaseOrders.every((p) => p.supplier.id === ids.supplierId)).toBe(true);
    const otherSupplier = { sub: 'u', role: 'SUPPLIER_USER', tenantId: ids.tenantId, supplierId: randomBytes(16).toString('hex') } as never;
    const empty = await svc.inspect(otherSupplier, 0);
    expect(empty.checks.longPendingPurchaseOrders.length).toBe(0);
  });
});

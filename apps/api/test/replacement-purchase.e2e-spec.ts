// SupplyBridge (c) 2026 www.djkz.top | 开发者: 微信 XTZDDJ / QQ 248197309 / admin@djkz.top
// REBUILT (Route B) — 依据 queues/outbox.processor.ts processReplacementRequired（镜像原件，换货补发）。原文件事故清零。
// 桩供应商连接器 + 实库验证补发采购单生成（按供应商分组/库存预留/Outbox）、幂等、无合格映射转人工、租户围栏。
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PrismaClient, Prisma } from '@prisma/client';
import { randomBytes, scryptSync } from 'node:crypto';
import { OutboxProcessor } from '../src/queues/outbox.processor';
import { FulfillmentStateService } from '../src/fulfillment/state-machine';
import { InventoryReservationService } from '../src/inventory/inventory-reservation.service';

const prisma = new PrismaClient();
const D = (v: string) => new Prisma.Decimal(v);
const suffix = `${Date.now()}-${randomBytes(2).toString('hex')}`;
const suppliers = { describeCapabilities: () => ({ createPurchaseOrder: { status: 'supported' } }) } as never;
const processor = new OutboxProcessor(
  prisma as never, suppliers, {} as never, new FulfillmentStateService(),
  new InventoryReservationService(), {} as never, {} as never, {} as never,
);
const ids: Record<string, string> = {};

async function makeCase(status = 'AWAITING_REPLACEMENT') {
  return prisma.afterSalesCase.create({ data: { tenantId: ids.tenantId, orderId: ids.orderId, type: 'EXCHANGE', status: status as never, reason: '换货', currency: 'CNY', refundAmount: D('0'), requestedById: ids.userId } });
}
async function addItem(caseId: string, quantity = 1) {
  return prisma.afterSalesItem.create({ data: { tenantId: ids.tenantId, caseId, orderItemId: ids.orderItemId, quantity, refundAmount: D('0'), responsibility: 'MERCHANT' } });
}
async function makeTask(caseId: string) {
  return prisma.outboxTask.create({ data: { tenantId: ids.tenantId, topic: 'after_sales.replacement_required', idempotencyKey: `${caseId}:replacement-required`, payload: { afterSalesCaseId: caseId }, status: 'ENQUEUED' } });
}

beforeAll(async () => {
  const tenant = await prisma.tenant.create({ data: { name: `Replacement-${suffix}`, status: 'ACTIVE' } });
  ids.tenantId = tenant.id;
  const store = await prisma.store.create({ data: { tenantId: tenant.id, platform: 'WOOCOMMERCE', externalId: `st-${suffix}`, name: '商城', webhookSecret: 's' } });
  const supplier = await prisma.supplier.create({ data: { tenantId: tenant.id, code: `sup-${suffix}`, name: '供应商', status: 'ACTIVE' } });
  const sp = await prisma.supplierProduct.create({ data: { tenantId: tenant.id, supplierId: supplier.id, externalProductId: `sp-${suffix}`, title: '供货', costPrice: D('35'), currency: 'CNY', isActive: true } });
  ids.supplierProductId = sp.id;
  const product = await prisma.product.create({ data: { tenantId: tenant.id, storeId: store.id, externalId: `p-${suffix}`, title: '商品', skus: { create: { tenantId: tenant.id, externalSku: `sku-${suffix}` } } }, include: { skus: true } });
  ids.skuId = product.skus[0].id;
  await prisma.productMapping.create({ data: { tenantId: tenant.id, skuId: ids.skuId, supplierProductId: sp.id, priority: 100, isEnabled: true } });
  await prisma.inventorySnapshot.create({ data: { tenantId: tenant.id, supplierProductId: sp.id, quantity: 50, trustStatus: 'TRUSTED', source: 'mock', observedAt: new Date() } });
  const order = await prisma.order.create({ data: { tenantId: tenant.id, storeId: store.id, externalOrderId: `o-${suffix}`, status: 'PAID' } });
  ids.orderId = order.id;
  const item = await prisma.orderItem.create({ data: { tenantId: tenant.id, orderId: order.id, skuId: ids.skuId, quantity: 10, salePrice: D('50'), titleSnapshot: '快照', lineTotal: D('500') } });
  ids.orderItemId = item.id;
  const salt = randomBytes(8).toString('hex');
  const user = await prisma.user.create({ data: { email: `rep-${suffix}@demo.test`, name: '商家', status: 'ACTIVE', passwordHash: `scrypt$${salt}$${scryptSync('Pass123456', salt, 64).toString('hex')}` } });
  ids.userId = user.id;
});
afterAll(async () => {
  const t = ids.tenantId;
  await prisma.inventoryMovement.deleteMany({ where: { tenantId: t } });
  await prisma.inventoryReservation.deleteMany({ where: { tenantId: t } });
  await prisma.purchaseOrderItem.deleteMany({ where: { tenantId: t } });
  await prisma.purchaseOrder.deleteMany({ where: { tenantId: t } });
  await prisma.outboxTask.deleteMany({ where: { tenantId: t } });
  await prisma.afterSalesItem.deleteMany({ where: { tenantId: t } });
  await prisma.afterSalesCase.deleteMany({ where: { tenantId: t } });
  await prisma.auditLog.deleteMany({ where: { tenantId: t } });
  await prisma.orderItem.deleteMany({ where: { tenantId: t } });
  await prisma.order.deleteMany({ where: { tenantId: t } });
  await prisma.inventorySnapshot.deleteMany({ where: { tenantId: t } });
  await prisma.productMapping.deleteMany({ where: { tenantId: t } });
  await prisma.productSku.deleteMany({ where: { tenantId: t } });
  await prisma.product.deleteMany({ where: { tenantId: t } });
  await prisma.supplierProduct.deleteMany({ where: { tenantId: t } });
  await prisma.supplier.deleteMany({ where: { tenantId: t } });
  await prisma.store.deleteMany({ where: { tenantId: t } });
  await prisma.tenant.deleteMany({ where: { id: t } });
  await prisma.user.deleteMany({ where: { id: ids.userId } });
  await prisma.$disconnect();
});

describe('换货补发采购', () => {
  it('AWAITING_REPLACEMENT 生成补发采购单与创建任务', async () => {
    const c = await makeCase();
    await addItem(c.id);
    const task = await makeTask(c.id);
    await processor.process(task.id);
    const replacement = await prisma.purchaseOrder.findFirst({ where: { tenantId: ids.tenantId, afterSalesCaseId: c.id, isReplacement: true } });
    expect(replacement).toBeTruthy();
    expect(replacement!.status).toBe('PENDING_ACCEPTANCE');
    const creationTask = await prisma.outboxTask.findFirst({ where: { tenantId: ids.tenantId, topic: 'supplier.purchase_order.created', idempotencyKey: replacement!.id } });
    expect(creationTask).toBeTruthy();
    const refreshed = await prisma.outboxTask.findUnique({ where: { id: task.id } });
    expect(refreshed!.status).toBe('COMPLETED');
  });
  it('非 AWAITING_REPLACEMENT 直接完成不建单', async () => {
    const c = await makeCase('COMPLETED');
    await addItem(c.id);
    const task = await makeTask(c.id);
    await processor.process(task.id);
    const count = await prisma.purchaseOrder.count({ where: { tenantId: ids.tenantId, afterSalesCaseId: c.id } });
    expect(count).toBe(0);
    expect((await prisma.outboxTask.findUnique({ where: { id: task.id } }))!.status).toBe('COMPLETED');
  });
  it('已有补发采购单幂等完成', async () => {
    const c = await makeCase();
    await addItem(c.id);
    const task1 = await makeTask(c.id);
    await processor.process(task1.id);
    const before = await prisma.purchaseOrder.count({ where: { tenantId: ids.tenantId, afterSalesCaseId: c.id } });
    const task2 = await prisma.outboxTask.create({ data: { tenantId: ids.tenantId, topic: 'after_sales.replacement_required', idempotencyKey: `${c.id}:replacement-required-2`, payload: { afterSalesCaseId: c.id }, status: 'ENQUEUED' } });
    await processor.process(task2.id);
    const after = await prisma.purchaseOrder.count({ where: { tenantId: ids.tenantId, afterSalesCaseId: c.id } });
    expect(after).toBe(before);
  });
  it('无合格库存快照 -> 转人工 MANUAL_REVIEW', async () => {
    const c = await makeCase();
    await prisma.afterSalesItem.create({ data: { tenantId: ids.tenantId, caseId: c.id, orderItemId: ids.orderItemId, quantity: 1, refundAmount: D('0'), responsibility: 'MERCHANT' } });
    // 移除快照使可用量为 null
    await prisma.inventorySnapshot.deleteMany({ where: { tenantId: ids.tenantId, supplierProductId: ids.supplierProductId } });
    const task = await makeTask(c.id);
    await processor.process(task.id);
    const refreshed = await prisma.afterSalesCase.findUnique({ where: { id: c.id } });
    expect(refreshed!.status).toBe('MANUAL_REVIEW');
    // 恢复快照供后续用例
    await prisma.inventorySnapshot.create({ data: { tenantId: ids.tenantId, supplierProductId: ids.supplierProductId, quantity: 50, trustStatus: 'TRUSTED', source: 'mock', observedAt: new Date() } });
  });
});

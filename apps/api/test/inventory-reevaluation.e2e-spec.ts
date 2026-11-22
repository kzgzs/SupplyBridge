// SupplyBridge (c) 2026 www.djkz.top | 开发者: 微信 XTZDDJ / QQ 248197309 / admin@djkz.top
// REBUILT (Route B) — 依据 queues/outbox.processor.ts reevaluateAfterInventoryRefresh（镜像原件）。原文件事故清零。
// 桩连接器 + 实库验证库存刷新后 MANUAL_REVIEW 采购单重评估：合格激活/订单非 PAID 跳过/库存不足跳过/活跃任务跳过。
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PrismaClient, Prisma } from '@prisma/client';
import { randomBytes } from 'node:crypto';
import { OutboxProcessor } from '../src/queues/outbox.processor';
import { FulfillmentStateService } from '../src/fulfillment/state-machine';
import { InventoryReservationService } from '../src/inventory/inventory-reservation.service';

const prisma = new PrismaClient();
const D = (v: string) => new Prisma.Decimal(v);
const suffix = `${Date.now()}-${randomBytes(2).toString('hex')}`;
let remoteQuantity = 50;
const suppliers = {
  describeCapabilities: () => ({ createPurchaseOrder: { status: 'supported' } }),
  purchaseOrderExists: async () => ({ status: 'supported', data: { exists: false, checkedAt: new Date().toISOString() } }),
} as never;
const catalog = {
  fetchInventory: async () => ({ quantity: remoteQuantity, observedAt: new Date().toISOString() }),
  fetchProduct: async () => ({ supplierProductId: ids.supplierProductId, title: '供货', costPrice: '35.0000', currency: 'CNY' }),
} as never;
const processor = new OutboxProcessor(prisma as never, suppliers, catalog, new FulfillmentStateService(), new InventoryReservationService(), {} as never, {} as never, {} as never);
const ids: Record<string, string> = {};
let supCounter = 0;

async function makeManualReviewPo(orderStatus = 'PAID') {
  const supplier = await prisma.supplier.create({ data: { tenantId: ids.tenantId, code: `sup-${suffix}-${supCounter++}`, name: '供应商' } });
  const order = await prisma.order.create({ data: { tenantId: ids.tenantId, storeId: ids.storeId, externalOrderId: `o-${suffix}-${supCounter}`, status: orderStatus as never } });
  const po = await prisma.purchaseOrder.create({ data: { tenantId: ids.tenantId, orderId: order.id, supplierId: supplier.id, status: 'MANUAL_REVIEW', totalCost: D('70'), frozenAt: new Date() } });
  await prisma.purchaseOrderItem.create({ data: { tenantId: ids.tenantId, purchaseOrderId: po.id, orderItemId: ids.orderItemId, supplierProductId: ids.supplierProductId, quantity: 2, costPrice: D('35'), currency: 'CNY', lineCost: D('70') } });
  return { order, po };
}
async function syncTask() {
  const task = await prisma.outboxTask.create({ data: { tenantId: ids.tenantId, topic: 'inventory.sync', idempotencyKey: randomBytes(8).toString('hex'), payload: { supplierProductId: ids.supplierProductId }, status: 'ENQUEUED' } });
  await processor.process(task.id);
}

beforeAll(async () => {
  const tenant = await prisma.tenant.create({ data: { name: `Reeval-${suffix}`, status: 'ACTIVE' } });
  ids.tenantId = tenant.id;
  const store = await prisma.store.create({ data: { tenantId: tenant.id, platform: 'WOOCOMMERCE', externalId: `st-${suffix}`, name: '商城', webhookSecret: 's' } });
  ids.storeId = store.id;
  const supplier = await prisma.supplier.create({ data: { tenantId: tenant.id, code: `supbase-${suffix}`, name: '基础供应商' } });
  const sp = await prisma.supplierProduct.create({ data: { tenantId: tenant.id, supplierId: supplier.id, externalProductId: `sp-${suffix}`, title: '供货', costPrice: D('35'), currency: 'CNY' } });
  ids.supplierProductId = sp.id;
  const product = await prisma.product.create({ data: { tenantId: tenant.id, storeId: store.id, externalId: `p-${suffix}`, title: '商品', skus: { create: { tenantId: tenant.id, externalSku: `sku-${suffix}` } } }, include: { skus: true } });
  ids.skuId = product.skus[0].id;
  await prisma.productMapping.create({ data: { tenantId: tenant.id, skuId: ids.skuId, supplierProductId: sp.id, priority: 100 } });
  const item = await prisma.orderItem.create({ data: { tenantId: tenant.id, orderId: (await prisma.order.create({ data: { tenantId: tenant.id, storeId: store.id, externalOrderId: `base-${suffix}`, status: 'PAID' } })).id, skuId: ids.skuId, quantity: 10, salePrice: D('50'), titleSnapshot: '快照', lineTotal: D('500') } });
  ids.orderItemId = item.id;
});
afterAll(async () => {
  const t = ids.tenantId;
  await prisma.inventoryMovement.deleteMany({ where: { tenantId: t } });
  await prisma.inventoryReservation.deleteMany({ where: { tenantId: t } });
  await prisma.auditLog.deleteMany({ where: { tenantId: t } });
  await prisma.purchaseOrderItem.deleteMany({ where: { tenantId: t } });
  await prisma.purchaseOrder.deleteMany({ where: { tenantId: t } });
  await prisma.outboxTask.deleteMany({ where: { tenantId: t } });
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
  await prisma.$disconnect();
});

describe('库存刷新后重评估', () => {
  it('合格 MANUAL_REVIEW 采购单被激活为 PENDING_ACCEPTANCE 并建任务', async () => {
    remoteQuantity = 50;
    const { order, po } = await makeManualReviewPo('PAID');
    await syncTask();
    const refreshed = await prisma.purchaseOrder.findUnique({ where: { id: po.id } });
    expect(refreshed!.status).toBe('PENDING_ACCEPTANCE');
    const creation = await prisma.outboxTask.findFirst({ where: { tenantId: ids.tenantId, topic: 'supplier.purchase_order.created', idempotencyKey: po.id } });
    expect(creation).toBeTruthy();
    const refreshedOrder = await prisma.order.findUnique({ where: { id: order.id } });
    expect(refreshedOrder!.status).toBe('PROCESSING');
  });
  it('订单非 PAID 不激活', async () => {
    remoteQuantity = 50;
    const { po } = await makeManualReviewPo('PROCESSING');
    await syncTask();
    expect((await prisma.purchaseOrder.findUnique({ where: { id: po.id } }))!.status).toBe('MANUAL_REVIEW');
  });
  it('库存不足不激活并记录阻塞审计', async () => {
    remoteQuantity = 1;
    const { po } = await makeManualReviewPo('PAID');
    await syncTask();
    expect((await prisma.purchaseOrder.findUnique({ where: { id: po.id } }))!.status).toBe('MANUAL_REVIEW');
    const audit = await prisma.auditLog.findFirst({ where: { tenantId: ids.tenantId, targetId: po.id, action: 'purchase.reevaluation_blocked' } });
    expect(audit).toBeTruthy();
    remoteQuantity = 50;
  });
  it('存在活跃创建任务不重复激活', async () => {
    remoteQuantity = 50;
    const { po } = await makeManualReviewPo('PAID');
    await prisma.outboxTask.create({ data: { tenantId: ids.tenantId, topic: 'supplier.purchase_order.created', idempotencyKey: po.id, payload: {}, status: 'PENDING' } });
    await syncTask();
    expect((await prisma.purchaseOrder.findUnique({ where: { id: po.id } }))!.status).toBe('MANUAL_REVIEW');
  });
});

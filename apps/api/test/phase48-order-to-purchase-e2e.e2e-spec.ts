// SupplyBridge (c) 2026 www.djkz.top | 开发者: 微信 XTZDDJ / QQ 248197309 / admin@djkz.top
// REBUILT (Route B) — 依据 queues/outbox.processor.ts 订单到采购全链路 + alibaba-procurement.service.ts（镜像原件，第48阶段）。原文件事故清零（43039字节）。
// 实库+桩连接器/状态机/预留+真实采购服务/路由器验证：alibaba 委托建单/supplier mock 建单写回/已存在外部单/SHIPPED/REJECTED 映射/取消订单/建单后取消告警/外部单缺单号人工/采购单缺失/幂等键不一致。
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PrismaClient, Prisma } from '@prisma/client';
import { randomBytes } from 'node:crypto';
import { OutboxProcessor } from '../src/queues/outbox.processor';
import { AlibabaProcurementService } from '../src/integrations/alibaba-procurement.service';
import { AlibabaAccountRouter } from '../src/integrations/alibaba-account-router.service';
import type { AlibabaProcurementClient } from '../src/integrations/alibaba-procurement.types';

const prisma = new PrismaClient();
const D = (v: string | number) => new Prisma.Decimal(v);
const suffix = `${Date.now()}-${randomBytes(2).toString('hex')}`;
const ids: Record<string, string> = {};
const address = { receiverName: '张三', phone: '138', provinceName: '河南', cityName: '南阳', districtName: '宛城', detailAddress: '路1号' };

const procClient: AlibabaProcurementClient = {
  source: 'MOCK_1688',
  createOrder: async (req) => ({ outOrderId: req.outOrderId, orderId: 'ext-1', status: 'RECEIVED', paymentStatus: 'UNPAID', source: 'MOCK', createdAt: new Date().toISOString(), raw: {} }),
  findOrderByOutOrderId: async ({ outOrderId }) => ({ outOrderId, status: 'FOUND', orderId: 'ext-1', externalStatus: 'RECEIVED', paymentStatus: 'UNPAID', source: 'MOCK', checkedAt: new Date().toISOString() }),
};
const reservationCalls: string[] = [];
const reservations = {
  markSubmittedForPurchaseOrder: async (_tx: unknown, i: { purchaseOrderId: string }) => { reservationCalls.push(`submitted:${i.purchaseOrderId}`); },
  confirmForPurchaseOrder: async (_tx: unknown, i: { purchaseOrderId: string }) => { reservationCalls.push(`confirmed:${i.purchaseOrderId}`); },
  releaseForPurchaseOrder: async (_tx: unknown, i: { purchaseOrderId: string }) => { reservationCalls.push(`released:${i.purchaseOrderId}`); },
};
const states = { assertPurchaseOrderTransition: () => {}, assertOrderTransition: () => {}, deriveOrderStatus: () => null };
let existsRecord: Record<string, unknown> | null = null;
let createStatus = 'RECEIVED';
let cancelDuringCreate = false;
const suppliers = {
  purchaseOrderExists: async () => ({ status: 'supported', data: existsRecord ?? { exists: false } }),
  createPurchaseOrder: async (input: { purchaseOrderId: string }) => {
    if (cancelDuringCreate) await prisma.purchaseOrder.update({ where: { id: input.purchaseOrderId }, data: { status: 'CANCELLED' } });
    return { status: 'supported', data: { supplierOrderNumber: 'SUP-1', status: createStatus, createdAt: new Date().toISOString() } };
  },
};
const router = new AlibabaAccountRouter(prisma as never);
const procurement = new AlibabaProcurementService(prisma as never, procClient as never, reservations as never, procClient, router);
const processor = new OutboxProcessor(prisma as never, suppliers as never, {} as never, states as never, reservations as never, procurement, {} as never, router);
const user = () => ({ tenantId: ids.tenantId, sub: ids.userId, role: 'TENANT_ADMIN' });

async function makePo(status = 'DRAFT') {
  const order = await prisma.order.create({ data: { tenantId: ids.tenantId, storeId: ids.storeId, externalOrderId: `ord-${randomBytes(3).toString('hex')}`, status: 'PAID', shippingAddress: address } });
  const oi = await prisma.orderItem.create({ data: { tenantId: ids.tenantId, orderId: order.id, skuId: ids.skuId, quantity: 2, salePrice: D('30.0000'), titleSnapshot: 'T', lineTotal: D('60.0000') } });
  const po = await prisma.purchaseOrder.create({ data: { tenantId: ids.tenantId, orderId: order.id, supplierId: ids.supplierId, status: status as never, totalCost: D('20.0000'), currency: 'CNY', frozenAt: new Date() } });
  await prisma.purchaseOrderItem.create({ data: { tenantId: ids.tenantId, purchaseOrderId: po.id, orderItemId: oi.id, supplierProductId: ids.spId, quantity: 2, costPrice: D('10.0000'), currency: 'CNY', lineCost: D('20.0000') } });
  return { order, po };
}
async function makePreview(poId: string) {
  return prisma.alibabaOrderPreview.create({ data: { tenantId: ids.tenantId, supplierId: ids.supplierId, productMappingId: ids.mappingId, purchaseOrderId: poId, mode: 'GENERAL', status: 'SUCCESS', source: 'MOCK', currency: 'CNY', quantity: 2, unitPrice: D('10.0000'), totalAmount: D('20.0000'), freightAmount: D('0.0000'), requestSnapshot: { supplierId: ids.supplierId, productMappingId: ids.mappingId, purchaseOrderId: poId, mode: 'GENERAL', quantity: 2, saleUnitPrice: '30.0000', address }, resultSnapshot: {}, contextHash: 'h', integrationAccountId: ids.accountId, routedStoreId: ids.storeId, previewedAt: new Date(), expiresAt: new Date(Date.now() + 3600000) } });
}
async function enqueue(poId: string, payload: Record<string, unknown>) {
  return prisma.outboxTask.create({ data: { tenantId: ids.tenantId, topic: 'supplier.purchase_order.created', idempotencyKey: poId, payload: { idempotencyKey: poId, ...payload } as Prisma.InputJsonValue, status: 'ENQUEUED', leaseExpiresAt: null } });
}

beforeAll(async () => {
  const tenant = await prisma.tenant.create({ data: { name: `P48e-${suffix}`, status: 'ACTIVE' } });
  ids.tenantId = tenant.id;
  const u = await prisma.user.create({ data: { email: `p48e-${suffix}@t.com`, name: 'U', status: 'ACTIVE', passwordHash: 'x' } });
  ids.userId = u.id;
  const store = await prisma.store.create({ data: { tenantId: tenant.id, platform: 'WOOCOMMERCE', externalId: `s-${suffix}`, name: '店', webhookSecret: 's' } });
  ids.storeId = store.id;
  const account = await prisma.integrationAccount.create({ data: { tenantId: tenant.id, storeId: store.id, provider: 'ALIBABA_1688', encryptedCredentials: 'enc', status: 'ACTIVE', expiresAt: new Date(Date.now() + 86400000) } });
  ids.accountId = account.id;
  const supplier = await prisma.supplier.create({ data: { tenantId: tenant.id, code: `S${suffix}`, name: '供', status: 'ACTIVE', settings: { alibaba1688: { accountId: account.id, allowedModes: ['GENERAL'] } } } });
  ids.supplierId = supplier.id;
  const sp = await prisma.supplierProduct.create({ data: { tenantId: tenant.id, supplierId: supplier.id, externalProductId: `offer-${suffix}`, title: 'SP', costPrice: D('10.0000'), currency: 'CNY', isActive: true } });
  ids.spId = sp.id;
  const product = await prisma.product.create({ data: { tenantId: tenant.id, storeId: store.id, externalId: `p-${suffix}`, title: 'P', status: 'ACTIVE', skus: { create: { tenantId: tenant.id, externalSku: `sku-${suffix}`, status: 'ACTIVE' } } }, include: { skus: true } });
  ids.skuId = product.skus[0].id;
  const mapping = await prisma.productMapping.create({ data: { tenantId: tenant.id, skuId: ids.skuId, supplierProductId: sp.id, priority: 1, isEnabled: true, externalSpecId: 'spec-1', externalSkuId: 'sku-1' } });
  ids.mappingId = mapping.id;
});
afterAll(async () => {
  const t = ids.tenantId;
  await prisma.alibabaPurchaseAttempt.deleteMany({ where: { tenantId: t } });
  await prisma.purchaseOrderVerification.deleteMany({ where: { tenantId: t } });
  await prisma.purchaseOrderItem.deleteMany({ where: { tenantId: t } });
  await prisma.purchaseOrder.deleteMany({ where: { tenantId: t } });
  await prisma.alibabaOrderPreview.deleteMany({ where: { tenantId: t } });
  await prisma.orderItem.deleteMany({ where: { tenantId: t } });
  await prisma.order.deleteMany({ where: { tenantId: t } });
  await prisma.outboxTask.deleteMany({ where: { tenantId: t } });
  await prisma.auditLog.deleteMany({ where: { tenantId: t } });
  await prisma.productMapping.deleteMany({ where: { tenantId: t } });
  await prisma.productSku.deleteMany({ where: { tenantId: t } });
  await prisma.product.deleteMany({ where: { tenantId: t } });
  await prisma.supplierProduct.deleteMany({ where: { tenantId: t } });
  await prisma.supplier.deleteMany({ where: { tenantId: t } });
  await prisma.integrationAccount.deleteMany({ where: { tenantId: t } });
  await prisma.store.deleteMany({ where: { tenantId: t } });
  await prisma.user.deleteMany({ where: { id: ids.userId } });
  await prisma.tenant.deleteMany({ where: { id: t } });
  await prisma.$disconnect();
});

describe('订单到采购全链路 e2e（processor）', () => {
  it('alibaba 采购任务委托采购服务成功终结', async () => {
    const { po } = await makePo();
    const preview = await makePreview(po.id);
    await procurement.startPurchase(user() as never, po.id, preview.id);
    const task = await prisma.outboxTask.findFirstOrThrow({ where: { tenantId: ids.tenantId, topic: 'alibaba.purchase_order.created', idempotencyKey: po.id } });
    await prisma.outboxTask.update({ where: { id: task.id }, data: { status: 'ENQUEUED', leaseExpiresAt: null } });
    await processor.process(task.id);
    const updated = await prisma.purchaseOrder.findUniqueOrThrow({ where: { id: po.id } });
    expect(updated.status).toBe('PENDING_ACCEPTANCE');
    expect((await prisma.outboxTask.findUniqueOrThrow({ where: { id: task.id } })).status).toBe('COMPLETED');
  });
  it('supplier mock 建单 RECEIVED 写回 PENDING_ACCEPTANCE', async () => {
    existsRecord = null; createStatus = 'RECEIVED'; cancelDuringCreate = false;
    const { po } = await makePo();
    const task = await enqueue(po.id, { purchaseOrderId: po.id });
    await processor.process(task.id);
    const updated = await prisma.purchaseOrder.findUniqueOrThrow({ where: { id: po.id } });
    expect(updated.status).toBe('PENDING_ACCEPTANCE');
    expect(updated.supplierOrderNumber).toBe('SUP-1');
    expect(reservationCalls).toContain(`submitted:${po.id}`);
  });
  it('supplier 已存在外部单 ACCEPTED 直接采信', async () => {
    existsRecord = { exists: true, supplierOrderNumber: 'SUP-EXIST', status: 'ACCEPTED', checkedAt: new Date().toISOString() };
    const { po } = await makePo();
    const task = await enqueue(po.id, { purchaseOrderId: po.id });
    await processor.process(task.id);
    const updated = await prisma.purchaseOrder.findUniqueOrThrow({ where: { id: po.id } });
    expect(updated.supplierOrderNumber).toBe('SUP-EXIST');
    expect(updated.status).toBe('ACCEPTED');
    existsRecord = null;
  });
  it('external SHIPPED 映射 SHIPPED 并确认预留', async () => {
    existsRecord = null; createStatus = 'SHIPPED';
    const { po } = await makePo();
    const task = await enqueue(po.id, { purchaseOrderId: po.id });
    await processor.process(task.id);
    const updated = await prisma.purchaseOrder.findUniqueOrThrow({ where: { id: po.id } });
    expect(updated.status).toBe('SHIPPED');
    expect(reservationCalls).toContain(`confirmed:${po.id}`);
    createStatus = 'RECEIVED';
  });
  it('external REJECTED 映射 REJECTED 并释放预留', async () => {
    existsRecord = null; createStatus = 'REJECTED';
    const { po } = await makePo();
    const task = await enqueue(po.id, { purchaseOrderId: po.id });
    await processor.process(task.id);
    const updated = await prisma.purchaseOrder.findUniqueOrThrow({ where: { id: po.id } });
    expect(updated.status).toBe('REJECTED');
    expect(reservationCalls).toContain(`released:${po.id}`);
    createStatus = 'RECEIVED';
  });
  it('取消订单直接完成任务', async () => {
    const { po } = await makePo('CANCELLED');
    const task = await enqueue(po.id, { purchaseOrderId: po.id });
    await processor.process(task.id);
    expect((await prisma.outboxTask.findUniqueOrThrow({ where: { id: task.id } })).status).toBe('COMPLETED');
  });
  it('建单后本地订单取消标记死信并告警', async () => {
    existsRecord = null; createStatus = 'RECEIVED'; cancelDuringCreate = true;
    const { po } = await makePo();
    const task = await enqueue(po.id, { purchaseOrderId: po.id });
    await processor.process(task.id);
    expect((await prisma.outboxTask.findUniqueOrThrow({ where: { id: task.id } })).status).toBe('DEAD');
    const alert = await prisma.auditLog.findFirst({ where: { tenantId: ids.tenantId, action: 'purchase_order.external_created_after_cancel', targetId: po.id } });
    expect(alert).not.toBeNull();
    cancelDuringCreate = false;
  });
  it('已存在外部单缺单号转人工并死信', async () => {
    existsRecord = { exists: true, status: 'RECEIVED', checkedAt: new Date().toISOString() };
    const { po } = await makePo();
    const task = await enqueue(po.id, { purchaseOrderId: po.id });
    await processor.process(task.id);
    expect((await prisma.outboxTask.findUniqueOrThrow({ where: { id: task.id } })).status).toBe('DEAD');
    const verification = await prisma.purchaseOrderVerification.findFirst({ where: { tenantId: ids.tenantId, purchaseOrderId: po.id, result: 'AMBIGUOUS' } });
    expect(verification).not.toBeNull();
    existsRecord = null;
  });
  it('采购单不存在标记死信', async () => {
    const missingId = '00000000-0000-0000-0000-000000000000';
    const task = await enqueue(missingId, { purchaseOrderId: missingId });
    await processor.process(task.id);
    expect((await prisma.outboxTask.findUniqueOrThrow({ where: { id: task.id } })).status).toBe('DEAD');
  });
  it('幂等键不一致标记死信', async () => {
    const { po } = await makePo();
    const task = await prisma.outboxTask.create({ data: { tenantId: ids.tenantId, topic: 'supplier.purchase_order.created', idempotencyKey: po.id, payload: { purchaseOrderId: po.id, idempotencyKey: 'wrong-key' }, status: 'ENQUEUED', leaseExpiresAt: null } });
    await processor.process(task.id);
    expect((await prisma.outboxTask.findUniqueOrThrow({ where: { id: task.id } })).status).toBe('DEAD');
  });
});

// SupplyBridge (c) 2026 www.djkz.top | 开发者: 微信 XTZDDJ / QQ 248197309 / admin@djkz.top
// REBUILT (Route B) — 依据 integrations/alibaba-procurement.service.ts + alibaba-procurement.types.ts（镜像原件，第43/48阶段）。原文件事故清零。
// 实库+桩采购客户端/预留服务+真实账号路由器验证：建单幂等/预览校验/成功终结/拒绝/建单后核实失败人工复核/超时歧义重试/FENXIAO 资格门禁。
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PrismaClient, Prisma } from '@prisma/client';
import { randomBytes } from 'node:crypto';
import { AlibabaProcurementService } from '../src/integrations/alibaba-procurement.service';
import { AlibabaAccountRouter } from '../src/integrations/alibaba-account-router.service';
import type { AlibabaProcurementClient, AlibabaPurchaseCreateRequest, AlibabaPurchaseVerificationResult } from '../src/integrations/alibaba-procurement.types';

const prisma = new PrismaClient();
const D = (v: string | number) => new Prisma.Decimal(v);
const suffix = `${Date.now()}-${randomBytes(2).toString('hex')}`;
const ids: Record<string, string> = {};
const address = { receiverName: '张三', phone: '13800000000', provinceName: '河南', cityName: '南阳', districtName: '宛城', detailAddress: '某路1号' };

let createBehavior: 'ok' | 'reject' | 'timeout' = 'ok';
let verifyStatus: 'FOUND' | 'NOT_FOUND' | 'UNREADABLE' | 'UNKNOWN' = 'FOUND';
const stubClient: AlibabaProcurementClient = {
  source: 'MOCK_1688',
  createOrder: async (req: AlibabaPurchaseCreateRequest) => {
    if (createBehavior === 'timeout') throw new Error('网络超时');
    if (createBehavior === 'reject') throw new Error('供应商拒绝接单');
    return { outOrderId: req.outOrderId, orderId: 'ext-order-1', status: 'RECEIVED', paymentStatus: 'UNPAID', source: 'MOCK_1688', createdAt: new Date().toISOString(), raw: {} };
  },
  findOrderByOutOrderId: async ({ outOrderId }): Promise<AlibabaPurchaseVerificationResult> => ({
    outOrderId, status: verifyStatus, orderId: verifyStatus === 'FOUND' ? 'ext-order-1' : undefined,
    externalStatus: verifyStatus === 'FOUND' ? 'RECEIVED' : undefined, paymentStatus: 'UNPAID', source: 'MOCK_1688', checkedAt: new Date().toISOString(),
  }),
};
const reservationCalls: string[] = [];
const reservations = {
  markSubmittedForPurchaseOrder: async (_tx: unknown, input: { purchaseOrderId: string }) => { reservationCalls.push(`submitted:${input.purchaseOrderId}`); },
  releaseForPurchaseOrder: async (_tx: unknown, input: { purchaseOrderId: string }) => { reservationCalls.push(`released:${input.purchaseOrderId}`); },
};
const router = new AlibabaAccountRouter(prisma as never);
const svc = new AlibabaProcurementService(prisma as never, stubClient as never, reservations as never, stubClient, router);
const user = () => ({ tenantId: ids.tenantId, sub: ids.userId, role: 'TENANT_ADMIN' });

async function makeContext(over: { poStatus?: string; previewStatus?: string; mode?: string; quantity?: number; expiresAt?: Date; noSnapshot?: boolean; fenxiao?: unknown } = {}) {
  const order = await prisma.order.create({ data: { tenantId: ids.tenantId, storeId: ids.storeId, externalOrderId: `ord-${randomBytes(3).toString('hex')}`, status: 'PAID', shippingAddress: address } });
  const oi = await prisma.orderItem.create({ data: { tenantId: ids.tenantId, orderId: order.id, skuId: ids.skuId, quantity: over.quantity ?? 2, salePrice: D('30.0000'), titleSnapshot: 'T', lineTotal: D('60.0000') } });
  const po = await prisma.purchaseOrder.create({ data: { tenantId: ids.tenantId, orderId: order.id, supplierId: ids.supplierId, status: (over.poStatus ?? 'DRAFT') as never, totalCost: D('20.0000'), currency: 'CNY', frozenAt: new Date() } });
  await prisma.purchaseOrderItem.create({ data: { tenantId: ids.tenantId, purchaseOrderId: po.id, orderItemId: oi.id, supplierProductId: ids.spId, quantity: over.quantity ?? 2, costPrice: D('10.0000'), currency: 'CNY', lineCost: D('20.0000') } });
  const preview = await prisma.alibabaOrderPreview.create({ data: {
    tenantId: ids.tenantId, supplierId: ids.supplierId, productMappingId: ids.mappingId, purchaseOrderId: po.id,
    mode: (over.mode ?? 'GENERAL') as never, status: (over.previewStatus ?? 'SUCCESS') as never, source: 'MOCK_1688', currency: 'CNY', quantity: over.quantity ?? 2,
    unitPrice: D('10.0000'), totalAmount: D('20.0000'), freightAmount: D('0.0000'),
    requestSnapshot: { supplierId: ids.supplierId, productMappingId: ids.mappingId, purchaseOrderId: po.id, mode: over.mode ?? 'GENERAL', quantity: over.quantity ?? 2, saleUnitPrice: '30.0000', address },
    resultSnapshot: over.fenxiao !== undefined ? { fenxiaoRelationship: over.fenxiao } : {},
    contextHash: 'h', integrationAccountId: over.noSnapshot ? null : ids.accountId, routedStoreId: over.noSnapshot ? null : ids.storeId,
    previewedAt: new Date(), expiresAt: over.expiresAt ?? new Date(Date.now() + 3600000),
  } });
  return { order, oi, po, preview };
}

beforeAll(async () => {
  const tenant = await prisma.tenant.create({ data: { name: `Proc-${suffix}`, status: 'ACTIVE' } });
  ids.tenantId = tenant.id;
  const u = await prisma.user.create({ data: { email: `proc-${suffix}@t.com`, name: 'U', status: 'ACTIVE', passwordHash: 'x' } });
  ids.userId = u.id;
  const store = await prisma.store.create({ data: { tenantId: tenant.id, platform: 'WOOCOMMERCE', externalId: `s-${suffix}`, name: '店', webhookSecret: 's' } });
  ids.storeId = store.id;
  const account = await prisma.integrationAccount.create({ data: { tenantId: tenant.id, storeId: store.id, provider: 'ALIBABA_1688', encryptedCredentials: 'enc', status: 'ACTIVE', expiresAt: new Date(Date.now() + 86400000) } });
  ids.accountId = account.id;
  const supplier = await prisma.supplier.create({ data: { tenantId: tenant.id, code: `S${suffix}`, name: '供', status: 'ACTIVE', settings: { alibaba1688: { accountId: account.id, allowedModes: ['GENERAL', 'FENXIAO'] } } } });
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

describe('1688 采购建单', () => {
  it('DRAFT 采购单发起建单创建 attempt 与任务', async () => {
    const { po, preview } = await makeContext();
    const result = await svc.startPurchase(user() as never, po.id, preview.id);
    expect(result.outOrderId).toBe(`SB1688-${po.id}`);
    expect(result.attempt.status).toBe('IN_PROGRESS');
    const task = await prisma.outboxTask.findFirst({ where: { tenantId: ids.tenantId, topic: 'alibaba.purchase_order.created', idempotencyKey: po.id } });
    expect(task!.status).toBe('PENDING');
  });
  it('重复发起建单幂等返回已有 attempt', async () => {
    const { po, preview } = await makeContext();
    const first = await svc.startPurchase(user() as never, po.id, preview.id);
    const second = await svc.startPurchase(user() as never, po.id, preview.id);
    expect(second.attempt.id).toBe(first.attempt.id);
  });
  it('非 DRAFT/FAILED 状态拒绝建单', async () => {
    const { po, preview } = await makeContext({ poStatus: 'ACCEPTED' });
    await expect(svc.startPurchase(user() as never, po.id, preview.id)).rejects.toThrow();
  });
  it('过期预览拒绝建单', async () => {
    const { po, preview } = await makeContext({ expiresAt: new Date(Date.now() - 1000) });
    await expect(svc.startPurchase(user() as never, po.id, preview.id)).rejects.toThrow();
  });
  it('缺少账号路由快照拒绝建单', async () => {
    const { po, preview } = await makeContext({ noSnapshot: true });
    await expect(svc.startPurchase(user() as never, po.id, preview.id)).rejects.toThrow();
  });
  it('建单成功终结为 PENDING_ACCEPTANCE', async () => {
    createBehavior = 'ok'; verifyStatus = 'FOUND';
    const { po, preview } = await makeContext();
    await svc.startPurchase(user() as never, po.id, preview.id);
    const task = await prisma.outboxTask.findFirstOrThrow({ where: { tenantId: ids.tenantId, topic: 'alibaba.purchase_order.created', idempotencyKey: po.id } });
    const result = await svc.processTaskById(task.id);
    expect(result.status).toBe('CREATED');
    const updated = await prisma.purchaseOrder.findUniqueOrThrow({ where: { id: po.id } });
    expect(updated.status).toBe('PENDING_ACCEPTANCE');
    expect(updated.supplierOrderNumber).toBe('ext-order-1');
    const attempt = await prisma.alibabaPurchaseAttempt.findUniqueOrThrow({ where: { purchaseOrderId: po.id } });
    expect(attempt.status).toBe('VERIFIED_FOUND');
  });
  it('建单拒绝终结为 REJECTED 并释放预留', async () => {
    createBehavior = 'reject';
    const { po, preview } = await makeContext();
    await svc.startPurchase(user() as never, po.id, preview.id);
    const task = await prisma.outboxTask.findFirstOrThrow({ where: { tenantId: ids.tenantId, topic: 'alibaba.purchase_order.created', idempotencyKey: po.id } });
    const result = await svc.processTaskById(task.id);
    expect(result.status).toBe('REJECTED');
    const updated = await prisma.purchaseOrder.findUniqueOrThrow({ where: { id: po.id } });
    expect(updated.status).toBe('REJECTED');
    expect(reservationCalls).toContain(`released:${po.id}`);
    createBehavior = 'ok';
  });
  it('建单后核实 NOT_FOUND 转人工复核', async () => {
    createBehavior = 'ok'; verifyStatus = 'NOT_FOUND';
    const { po, preview } = await makeContext();
    await svc.startPurchase(user() as never, po.id, preview.id);
    const task = await prisma.outboxTask.findFirstOrThrow({ where: { tenantId: ids.tenantId, topic: 'alibaba.purchase_order.created', idempotencyKey: po.id } });
    const result = await svc.processTaskById(task.id);
    expect(result.status).toBe('MANUAL_REVIEW');
    const updated = await prisma.purchaseOrder.findUniqueOrThrow({ where: { id: po.id } });
    expect(updated.status).toBe('MANUAL_REVIEW');
    verifyStatus = 'FOUND';
  });
  it('网络超时转歧义重试', async () => {
    createBehavior = 'timeout';
    const { po, preview } = await makeContext();
    await svc.startPurchase(user() as never, po.id, preview.id);
    const task = await prisma.outboxTask.findFirstOrThrow({ where: { tenantId: ids.tenantId, topic: 'alibaba.purchase_order.created', idempotencyKey: po.id } });
    const result = await svc.processTaskById(task.id);
    expect(result.status).toBe('AMBIGUOUS');
    const attempt = await prisma.alibabaPurchaseAttempt.findUniqueOrThrow({ where: { purchaseOrderId: po.id } });
    expect(attempt.status).toBe('UNKNOWN');
    createBehavior = 'ok';
  });
  it('FENXIAO 缺少资格凭证阻止建单', async () => {
    const { po, preview } = await makeContext({ mode: 'FENXIAO', fenxiao: null });
    await svc.startPurchase(user() as never, po.id, preview.id);
    const task = await prisma.outboxTask.findFirstOrThrow({ where: { tenantId: ids.tenantId, topic: 'alibaba.purchase_order.created', idempotencyKey: po.id } });
    await expect(svc.processTaskById(task.id)).rejects.toThrow();
  });
});

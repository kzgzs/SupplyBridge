// SupplyBridge (c) 2026 www.djkz.top | 开发者: 微信 XTZDDJ / QQ 248197309 / admin@djkz.top
// REBUILT (Route B) — 依据 integrations/alibaba-procurement.service.ts 执行权租约机制（镜像原件，第48阶段 fencing）。原文件事故清零。
// 实库验证：租约领取/活跃租约互斥/过期重领版本递增/缺令牌拒绝/旧 Worker 写回阻止/租户不一致终结/旧 Worker 不能覆盖新租约。
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PrismaClient, Prisma } from '@prisma/client';
import { randomBytes } from 'node:crypto';
import { AlibabaProcurementService, AlibabaWorkerLeaseLostError } from '../src/integrations/alibaba-procurement.service';
import { AlibabaAccountRouter } from '../src/integrations/alibaba-account-router.service';
import type { AlibabaProcurementClient } from '../src/integrations/alibaba-procurement.types';

const prisma = new PrismaClient();
const D = (v: string | number) => new Prisma.Decimal(v);
const suffix = `${Date.now()}-${randomBytes(2).toString('hex')}`;
const ids: Record<string, string> = {};
const address = { receiverName: '张三', phone: '138', provinceName: '河南', cityName: '南阳', districtName: '宛城', detailAddress: '路1号' };
const stubClient: AlibabaProcurementClient = {
  source: 'MOCK_1688',
  createOrder: async (req) => ({ outOrderId: req.outOrderId, orderId: 'ext-1', status: 'RECEIVED', paymentStatus: 'UNPAID', source: 'MOCK', createdAt: new Date().toISOString(), raw: {} }),
  findOrderByOutOrderId: async ({ outOrderId }) => ({ outOrderId, status: 'FOUND', orderId: 'ext-1', externalStatus: 'RECEIVED', paymentStatus: 'UNPAID', source: 'MOCK', checkedAt: new Date().toISOString() }),
};
const reservations = { markSubmittedForPurchaseOrder: async () => {}, releaseForPurchaseOrder: async () => {} };
const router = new AlibabaAccountRouter(prisma as never);
const svc = new AlibabaProcurementService(prisma as never, stubClient as never, reservations as never, stubClient, router);
const user = () => ({ tenantId: ids.tenantId, sub: ids.userId, role: 'TENANT_ADMIN' });

async function makeTask() {
  const order = await prisma.order.create({ data: { tenantId: ids.tenantId, storeId: ids.storeId, externalOrderId: `ord-${randomBytes(3).toString('hex')}`, status: 'PAID', shippingAddress: address } });
  const oi = await prisma.orderItem.create({ data: { tenantId: ids.tenantId, orderId: order.id, skuId: ids.skuId, quantity: 2, salePrice: D('30.0000'), titleSnapshot: 'T', lineTotal: D('60.0000') } });
  const po = await prisma.purchaseOrder.create({ data: { tenantId: ids.tenantId, orderId: order.id, supplierId: ids.supplierId, status: 'DRAFT', totalCost: D('20.0000'), currency: 'CNY', frozenAt: new Date() } });
  await prisma.purchaseOrderItem.create({ data: { tenantId: ids.tenantId, purchaseOrderId: po.id, orderItemId: oi.id, supplierProductId: ids.spId, quantity: 2, costPrice: D('10.0000'), currency: 'CNY', lineCost: D('20.0000') } });
  const preview = await prisma.alibabaOrderPreview.create({ data: { tenantId: ids.tenantId, supplierId: ids.supplierId, productMappingId: ids.mappingId, purchaseOrderId: po.id, mode: 'GENERAL', status: 'SUCCESS', source: 'MOCK', currency: 'CNY', quantity: 2, unitPrice: D('10.0000'), totalAmount: D('20.0000'), freightAmount: D('0.0000'), requestSnapshot: { supplierId: ids.supplierId, productMappingId: ids.mappingId, purchaseOrderId: po.id, mode: 'GENERAL', quantity: 2, saleUnitPrice: '30.0000', address }, resultSnapshot: {}, contextHash: 'h', integrationAccountId: ids.accountId, routedStoreId: ids.storeId, previewedAt: new Date(), expiresAt: new Date(Date.now() + 3600000) } });
  await svc.startPurchase(user() as never, po.id, preview.id);
  const task = await prisma.outboxTask.findFirstOrThrow({ where: { tenantId: ids.tenantId, topic: 'alibaba.purchase_order.created', idempotencyKey: po.id } });
  return { po, task };
}

beforeAll(async () => {
  const tenant = await prisma.tenant.create({ data: { name: `Fence-${suffix}`, status: 'ACTIVE' } });
  ids.tenantId = tenant.id;
  const u = await prisma.user.create({ data: { email: `fence-${suffix}@t.com`, name: 'U', status: 'ACTIVE', passwordHash: 'x' } });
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

describe('1688 采购执行权 fencing', () => {
  it('领取租约递增版本并写入令牌', async () => {
    const { task } = await makeTask();
    const acquired = await svc.acquireTask(task.id);
    expect(acquired!.status).toBe('ENQUEUED');
    expect(acquired!.leaseVersion).toBe(1);
    expect(acquired!.leaseToken).toBeTruthy();
    expect(acquired!.leaseExpiresAt!.getTime()).toBeGreaterThan(Date.now());
  });
  it('活跃租约阻止重复领取', async () => {
    const { task } = await makeTask();
    await svc.acquireTask(task.id);
    const second = await svc.acquireTask(task.id);
    expect(second).toBeNull();
  });
  it('过期租约可重新领取并递增版本', async () => {
    const { task } = await makeTask();
    await svc.acquireTask(task.id);
    await prisma.outboxTask.update({ where: { id: task.id }, data: { leaseExpiresAt: new Date(Date.now() - 1000) } });
    const reacquired = await svc.acquireTask(task.id);
    expect(reacquired!.leaseVersion).toBe(2);
  });
  it('缺令牌的任务拒绝构造执行权', () => {
    expect(() => svc.authorityOf({ id: 'x', tenantId: ids.tenantId, leaseVersion: 1, leaseToken: null } as never)).toThrow(AlibabaWorkerLeaseLostError);
  });
  it('旧 Worker 写回被版本不匹配阻止', async () => {
    const { task } = await makeTask();
    const oldTask = await svc.acquireTask(task.id);
    await prisma.outboxTask.update({ where: { id: task.id }, data: { leaseExpiresAt: new Date(Date.now() - 1000) } });
    await svc.acquireTask(task.id);
    await expect(svc.processExistingTask(oldTask!)).rejects.toThrow(AlibabaWorkerLeaseLostError);
  });
  it('租户不一致阻止建单并终结任务', async () => {
    const { task } = await makeTask();
    const acquired = await svc.acquireTask(task.id);
    const forged = { ...acquired!, tenantId: 'other-tenant' };
    await expect(svc.processExistingTask(forged as never)).rejects.toThrow();
    const dead = await prisma.outboxTask.findUniqueOrThrow({ where: { id: task.id } });
    expect(dead.status).toBe('DEAD');
  });
  it('旧 Worker 不能安排重试覆盖新租约', async () => {
    const { task } = await makeTask();
    const oldTask = await svc.acquireTask(task.id);
    await prisma.outboxTask.update({ where: { id: task.id }, data: { leaseExpiresAt: new Date(Date.now() - 1000) } });
    const newTask = await svc.acquireTask(task.id);
    await expect((svc as unknown as { scheduleRetry: (t: unknown, at: Date, msg: string) => Promise<void> }).scheduleRetry(oldTask, new Date(), 'x')).rejects.toThrow(AlibabaWorkerLeaseLostError);
    const current = await prisma.outboxTask.findUniqueOrThrow({ where: { id: task.id } });
    expect(current.leaseToken).toBe(newTask!.leaseToken);
    expect(current.leaseVersion).toBe(2);
  });
});

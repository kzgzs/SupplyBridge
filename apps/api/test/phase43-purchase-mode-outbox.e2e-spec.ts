// SupplyBridge (c) 2026 www.djkz.top | 开发者: 微信 XTZDDJ / QQ 248197309 / admin@djkz.top
// REBUILT (Route B) — 依据 queues/outbox.processor.ts resolveAlibabaPurchaseRoute/readFenxiaoEvidence（镜像原件，第43阶段）。原文件事故清零。
// 实库 + 真实账号路由验证采购路由解析：无尝试回退/模式权威/预览一致/快照失败关闭/代销凭证三态守卫。
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PrismaClient, Prisma } from '@prisma/client';
import { randomBytes } from 'node:crypto';
import { OutboxProcessor } from '../src/queues/outbox.processor';
import { FulfillmentStateService } from '../src/fulfillment/state-machine';
import { InventoryReservationService } from '../src/inventory/inventory-reservation.service';
import { AlibabaAccountRouter } from '../src/integrations/alibaba-account-router.service';

const prisma = new PrismaClient();
const D = (v: string) => new Prisma.Decimal(v);
const suffix = `${Date.now()}-${randomBytes(2).toString('hex')}`;
const ids: Record<string, string> = {};
const processor = new OutboxProcessor(prisma as never, {} as never, {} as never, new FulfillmentStateService(), new InventoryReservationService(), {} as never, {} as never, new AlibabaAccountRouter(prisma as never));
const resolve = (po: { id: string; tenantId: string; supplierId: string }, payload: Record<string, unknown> = {}) =>
  (processor as unknown as { resolveAlibabaPurchaseRoute: (c: unknown, p: unknown, pl: unknown) => Promise<{ mode: string; routedStoreId: string; fenxiaoRelationship?: { qualification: string } } | null> })
    .resolveAlibabaPurchaseRoute({ tenantId: ids.tenantId }, po, payload);
let counter = 0;

async function makePo() {
  const order = await prisma.order.create({ data: { tenantId: ids.tenantId, storeId: ids.storeId, externalOrderId: `o-${suffix}-${counter++}`, status: 'PAID' } });
  return prisma.purchaseOrder.create({ data: { tenantId: ids.tenantId, orderId: order.id, supplierId: ids.supplierId, status: 'PENDING_ACCEPTANCE', totalCost: D('60'), frozenAt: new Date() } });
}
async function makePreview(mode: string, status = 'SUCCESS', resultSnapshot: unknown = {}) {
  return prisma.alibabaOrderPreview.create({ data: { tenantId: ids.tenantId, supplierId: ids.supplierId, mode: mode as never, status: status as never, source: 'MOCK_1688', currency: 'CNY', quantity: 2, requestSnapshot: {} as never, resultSnapshot: resultSnapshot as never, contextHash: randomBytes(16).toString('hex'), integrationAccountId: ids.accountId, routedStoreId: ids.storeId, previewedAt: new Date(), expiresAt: new Date(Date.now() + 300000) } });
}
async function makeAttempt(poId: string, previewId: string, mode: string, over: Record<string, unknown> = {}) {
  return prisma.alibabaPurchaseAttempt.create({ data: { tenantId: ids.tenantId, purchaseOrderId: poId, previewId, outOrderId: `out-${suffix}-${counter++}`, mode: mode as never, requestSnapshot: {} as never, integrationAccountId: ids.accountId, routedStoreId: ids.storeId, ...over } });
}
const fenxiaoEvidence = (qualification: string) => ({ fenxiaoRelationship: { active: true, qualification, evidenceSource: 'mock', verifiedAt: new Date().toISOString() } });

beforeAll(async () => {
  const tenant = await prisma.tenant.create({ data: { name: `Mode43-${suffix}`, status: 'ACTIVE' } });
  ids.tenantId = tenant.id;
  const store = await prisma.store.create({ data: { tenantId: tenant.id, platform: 'WOOCOMMERCE', externalId: `st-${suffix}`, name: '商城', webhookSecret: 's' } });
  ids.storeId = store.id;
  const supplier = await prisma.supplier.create({ data: { tenantId: tenant.id, code: `sup-${suffix}`, name: '供应商', status: 'ACTIVE' } });
  ids.supplierId = supplier.id;
  const account = await prisma.integrationAccount.create({ data: { tenantId: tenant.id, storeId: store.id, provider: 'ALIBABA_1688', encryptedCredentials: 'enc', status: 'ACTIVE', expiresAt: new Date(Date.now() + 86400000) } });
  ids.accountId = account.id;
});
afterAll(async () => {
  const t = ids.tenantId;
  await prisma.alibabaPurchaseAttempt.deleteMany({ where: { tenantId: t } });
  await prisma.alibabaOrderPreview.deleteMany({ where: { tenantId: t } });
  await prisma.inventoryAlert.deleteMany({ where: { tenantId: t } });
  await prisma.purchaseOrder.deleteMany({ where: { tenantId: t } });
  await prisma.order.deleteMany({ where: { tenantId: t } });
  await prisma.integrationAccount.deleteMany({ where: { tenantId: t } });
  await prisma.supplier.deleteMany({ where: { tenantId: t } });
  await prisma.store.deleteMany({ where: { tenantId: t } });
  await prisma.tenant.deleteMany({ where: { id: t } });
  await prisma.$disconnect();
});

describe('1688 采购模式路由', () => {
  it('无采购尝试 -> 回退普通供应商（null）', async () => {
    const po = await makePo();
    expect(await resolve(po)).toBeNull();
  });
  it('GENERAL 有效尝试 -> 解析模式与商店', async () => {
    const po = await makePo();
    const preview = await makePreview('GENERAL');
    await makeAttempt(po.id, preview.id, 'GENERAL');
    const res = await resolve(po);
    expect(res!.mode).toBe('GENERAL');
    expect(res!.routedStoreId).toBe(ids.storeId);
  });
  it('任务模式与尝试不一致 -> 阻断', async () => {
    const po = await makePo();
    const preview = await makePreview('GENERAL');
    await makeAttempt(po.id, preview.id, 'GENERAL');
    await expect(resolve(po, { mode: 'FENXIAO' })).rejects.toThrow();
  });
  it('预览状态异常 -> 阻断', async () => {
    const po = await makePo();
    const preview = await makePreview('GENERAL', 'FAILED');
    await makeAttempt(po.id, preview.id, 'GENERAL');
    await expect(resolve(po)).rejects.toThrow();
  });
  it('预览模式与尝试不一致 -> 阻断', async () => {
    const po = await makePo();
    const preview = await makePreview('FENXIAO');
    await makeAttempt(po.id, preview.id, 'GENERAL');
    await expect(resolve(po)).rejects.toThrow();
  });
  it('账号快照撤销 -> 失败关闭', async () => {
    const po = await makePo();
    const preview = await makePreview('GENERAL');
    await makeAttempt(po.id, preview.id, 'GENERAL');
    await prisma.integrationAccount.update({ where: { id: ids.accountId }, data: { status: 'REVOKED' } });
    await expect(resolve(po)).rejects.toThrow();
    await prisma.integrationAccount.update({ where: { id: ids.accountId }, data: { status: 'ACTIVE' } });
  });
  it('FENXIAO 官方资格凭证 -> 解析代销关系', async () => {
    const po = await makePo();
    const preview = await makePreview('FENXIAO', 'SUCCESS', fenxiaoEvidence('OFFICIAL_VERIFIED'));
    await makeAttempt(po.id, preview.id, 'FENXIAO');
    const res = await resolve(po);
    expect(res!.fenxiaoRelationship!.qualification).toBe('OFFICIAL_VERIFIED');
  });
  it('FENXIAO 未验证资格 -> 阻断', async () => {
    const po = await makePo();
    const preview = await makePreview('FENXIAO', 'SUCCESS', fenxiaoEvidence('UNVERIFIED'));
    await makeAttempt(po.id, preview.id, 'FENXIAO');
    await expect(resolve(po)).rejects.toThrow();
  });
  it('FENXIAO 缺凭证 -> 阻断', async () => {
    const po = await makePo();
    const preview = await makePreview('FENXIAO', 'SUCCESS', {});
    await makeAttempt(po.id, preview.id, 'FENXIAO');
    await expect(resolve(po)).rejects.toThrow();
  });
});

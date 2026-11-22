// SupplyBridge (c) 2026 www.djkz.top | 开发者: 微信 XTZDDJ / QQ 248197309 / admin@djkz.top
// REBUILT (Route B) — 依据 queues/outbox.processor.ts woocommerce.after_sales.updated 分支（镜像原件）。原文件事故清零。
// mock global.fetch + 实库验证售后回写：成功同步/HTTP 失败重试/缺站点地址重试/租户围栏死信，并校验回写签名。
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { PrismaClient, Prisma } from '@prisma/client';
import { createHmac, randomBytes, scryptSync } from 'node:crypto';
import { OutboxProcessor } from '../src/queues/outbox.processor';
import { FulfillmentStateService } from '../src/fulfillment/state-machine';
import { InventoryReservationService } from '../src/inventory/inventory-reservation.service';

const prisma = new PrismaClient();
const D = (v: string) => new Prisma.Decimal(v);
const suffix = `${Date.now()}-${randomBytes(2).toString('hex')}`;
const SECRET = 'whsec-woo';
const processor = new OutboxProcessor(prisma as never, {} as never, {} as never, new FulfillmentStateService(), new InventoryReservationService(), {} as never, {} as never, {} as never);
const ids: Record<string, string> = {};
let fetchMock: ReturnType<typeof vi.fn>;

beforeEach(() => { fetchMock = vi.fn(async () => ({ ok: true, status: 200, json: async () => ({ refundId: 'rf-1', status: 'SYNCED' }) })); vi.stubGlobal('fetch', fetchMock); });
afterEach(() => { vi.unstubAllGlobals(); });

async function makeCase() {
  return prisma.afterSalesCase.create({ data: { tenantId: ids.tenantId, orderId: ids.orderId, type: 'REFUND', status: 'APPROVED', reason: '退款', currency: 'CNY', refundAmount: D('50'), requestedById: ids.userId } });
}
async function makeTask(caseId: string) {
  return prisma.outboxTask.create({ data: { tenantId: ids.tenantId, topic: 'woocommerce.after_sales.updated', idempotencyKey: `${caseId}:reviewed`, payload: { afterSalesCaseId: caseId, event: 'reviewed' }, status: 'ENQUEUED' } });
}

beforeAll(async () => {
  const tenant = await prisma.tenant.create({ data: { name: `WooSync-${suffix}`, status: 'ACTIVE' } });
  ids.tenantId = tenant.id;
  const store = await prisma.store.create({ data: { tenantId: tenant.id, platform: 'WOOCOMMERCE', externalId: `st-${suffix}`, name: '商城', webhookSecret: SECRET, settings: { siteUrl: 'https://shop.example.com' } } });
  ids.storeId = store.id;
  const product = await prisma.product.create({ data: { tenantId: tenant.id, storeId: store.id, externalId: `p-${suffix}`, title: '商品', skus: { create: { tenantId: tenant.id, externalSku: `sku-${suffix}` } } }, include: { skus: true } });
  const order = await prisma.order.create({ data: { tenantId: tenant.id, storeId: store.id, externalOrderId: `o-${suffix}`, status: 'PAID' } });
  ids.orderId = order.id;
  const item = await prisma.orderItem.create({ data: { tenantId: tenant.id, orderId: order.id, skuId: product.skus[0].id, quantity: 1, salePrice: D('50'), titleSnapshot: '快照', lineTotal: D('50') } });
  ids.orderItemId = item.id;
  const salt = randomBytes(8).toString('hex');
  const user = await prisma.user.create({ data: { email: `woo-${suffix}@demo.test`, name: '商家', status: 'ACTIVE', passwordHash: `scrypt$${salt}$${scryptSync('Pass123456', salt, 64).toString('hex')}` } });
  ids.userId = user.id;
});
afterAll(async () => {
  const t = ids.tenantId;
  await prisma.afterSalesItem.deleteMany({ where: { tenantId: t } });
  await prisma.afterSalesCase.deleteMany({ where: { tenantId: t } });
  await prisma.auditLog.deleteMany({ where: { tenantId: t } });
  await prisma.outboxTask.deleteMany({ where: { tenantId: t } });
  await prisma.orderItem.deleteMany({ where: { tenantId: t } });
  await prisma.order.deleteMany({ where: { tenantId: t } });
  await prisma.productSku.deleteMany({ where: { tenantId: t } });
  await prisma.product.deleteMany({ where: { tenantId: t } });
  await prisma.store.deleteMany({ where: { tenantId: t } });
  await prisma.tenant.deleteMany({ where: { id: t } });
  await prisma.user.deleteMany({ where: { id: ids.userId } });
  await prisma.$disconnect();
});

describe('售后回写 WooCommerce', () => {
  it('成功同步并校验签名', async () => {
    const c = await makeCase();
    await prisma.afterSalesItem.create({ data: { tenantId: ids.tenantId, caseId: c.id, orderItemId: ids.orderItemId, quantity: 1, refundAmount: D('50'), responsibility: 'MERCHANT' } });
    const task = await makeTask(c.id);
    await processor.process(task.id);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe('https://shop.example.com/wp-json/supplybridge/v1/after-sales');
    const expectedSig = 'sha256=' + createHmac('sha256', SECRET).update(init.body).digest('hex');
    expect(init.headers['X-SupplyBridge-Signature']).toBe(expectedSig);
    const refreshed = await prisma.afterSalesCase.findUnique({ where: { id: c.id } });
    expect(refreshed!.woocommerceSyncStatus).toBe('SYNCED');
    expect(refreshed!.woocommerceRefundId).toBe('rf-1');
    expect((await prisma.outboxTask.findUnique({ where: { id: task.id } }))!.status).toBe('COMPLETED');
  });
  it('HTTP 失败 -> 重试不完成', async () => {
    fetchMock.mockResolvedValue({ ok: false, status: 500, json: async () => ({}) });
    const c = await makeCase();
    const task = await makeTask(c.id);
    await expect(processor.process(task.id)).rejects.toThrow('HTTP 500');
    const refreshed = await prisma.outboxTask.findUnique({ where: { id: task.id } });
    expect(refreshed!.status).not.toBe('COMPLETED');
  });
  it('缺站点地址 -> 重试', async () => {
    await prisma.store.update({ where: { id: ids.storeId }, data: { settings: {} } });
    const c = await makeCase();
    const task = await makeTask(c.id);
    await expect(processor.process(task.id)).rejects.toThrow('站点地址');
    expect((await prisma.outboxTask.findUnique({ where: { id: task.id } }))!.status).not.toBe('COMPLETED');
    await prisma.store.update({ where: { id: ids.storeId }, data: { settings: { siteUrl: 'https://shop.example.com' } } });
  });
  it('租户不一致 -> 死信', async () => {
    const other = await prisma.tenant.create({ data: { name: `Other-${suffix}`, status: 'ACTIVE' } });
    const c = await makeCase();
    const task = await prisma.outboxTask.create({ data: { tenantId: other.id, topic: 'woocommerce.after_sales.updated', idempotencyKey: `${c.id}:x`, payload: { afterSalesCaseId: c.id, event: 'reviewed' }, status: 'ENQUEUED' } });
    await processor.process(task.id);
    expect((await prisma.outboxTask.findUnique({ where: { id: task.id } }))!.status).toBe('DEAD');
    await prisma.outboxTask.deleteMany({ where: { tenantId: other.id } });
    await prisma.tenant.delete({ where: { id: other.id } });
  });
});

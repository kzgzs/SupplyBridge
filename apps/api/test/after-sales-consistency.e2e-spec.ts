// SupplyBridge (c) 2026 www.djkz.top | 开发者: 微信 XTZDDJ / QQ 248197309 / admin@djkz.top
// REBUILT (Route B) — 依据 operations/after-sales-consistency.service.ts（镜像原件）。原文件事故清零。
// 实库验证售后一致性巡检：退款金额/数量/明细缺失/换货补发缺失/WooCommerce 同步矛盾/死信告警，及指纹幂等与解决。
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PrismaClient, Prisma } from '@prisma/client';
import { randomBytes, scryptSync } from 'node:crypto';
import { AfterSalesConsistencyService } from '../src/operations/after-sales-consistency.service';

const prisma = new PrismaClient();
const D = (v: string) => new Prisma.Decimal(v);
const suffix = `${Date.now()}-${randomBytes(2).toString('hex')}`;
const svc = new AfterSalesConsistencyService(prisma as never);
const ids: Record<string, string> = {};
const admin = () => ({ sub: ids.userId, role: 'MERCHANT_ADMIN', tenantId: ids.tenantId }) as never;
const PREFIX = AfterSalesConsistencyService.TYPE_PREFIX;

async function makeCase(opts: { type?: string; status?: string; refund?: string; items?: Array<{ quantity: number; refund: string }>; syncStatus?: string | null; refundId?: string | null } = {}) {
  const c = await prisma.afterSalesCase.create({
    data: { tenantId: ids.tenantId, orderId: ids.orderId, type: (opts.type ?? 'REFUND') as never, status: (opts.status ?? 'REQUESTED') as never, reason: '一致性测试', currency: 'CNY', refundAmount: D(opts.refund ?? '50'), requestedById: ids.userId, woocommerceSyncStatus: (opts.syncStatus ?? null) as never, woocommerceRefundId: opts.refundId ?? null },
  });
  for (const item of opts.items ?? [{ quantity: 1, refund: '50' }]) {
    await prisma.afterSalesItem.create({ data: { tenantId: ids.tenantId, caseId: c.id, orderItemId: ids.orderItemId, quantity: item.quantity, refundAmount: D(item.refund), responsibility: 'MERCHANT' } });
  }
  return c;
}
const alertOf = (type: string, caseId: string) => prisma.inventoryAlert.findFirst({ where: { tenantId: ids.tenantId, type: `${PREFIX}${type}`, fingerprint: { contains: caseId } } });

beforeAll(async () => {
  const tenant = await prisma.tenant.create({ data: { name: `ASCons-${suffix}`, status: 'ACTIVE' } });
  ids.tenantId = tenant.id;
  const store = await prisma.store.create({ data: { tenantId: tenant.id, platform: 'WOOCOMMERCE', externalId: `st-${suffix}`, name: '商城', webhookSecret: 's' } });
  const order = await prisma.order.create({ data: { tenantId: tenant.id, storeId: store.id, externalOrderId: `o-${suffix}`, status: 'PAID' } });
  ids.orderId = order.id;
  const product = await prisma.product.create({ data: { tenantId: tenant.id, storeId: store.id, externalId: `p-${suffix}`, title: '商品', skus: { create: { tenantId: tenant.id, externalSku: `sku-${suffix}` } } }, include: { skus: true } });
  const item = await prisma.orderItem.create({ data: { tenantId: tenant.id, orderId: order.id, skuId: product.skus[0].id, quantity: 5, salePrice: D('50'), titleSnapshot: '快照', lineTotal: D('250') } });
  ids.orderItemId = item.id;
  const salt = randomBytes(8).toString('hex');
  const user = await prisma.user.create({ data: { email: `asc-${suffix}@demo.test`, name: '商家', status: 'ACTIVE', passwordHash: `scrypt$${salt}$${scryptSync('Pass123456', salt, 64).toString('hex')}` } });
  ids.userId = user.id;
});
afterAll(async () => {
  const t = ids.tenantId;
  await prisma.inventoryAlert.deleteMany({ where: { tenantId: t } });
  await prisma.afterSalesItem.deleteMany({ where: { tenantId: t } });
  await prisma.afterSalesCase.deleteMany({ where: { tenantId: t } });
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

describe('售后一致性巡检', () => {
  it('干净退款单无异常', async () => {
    const c = await makeCase();
    const result = await svc.inspect(admin());
    expect(result.records.filter((r) => r.caseId === c.id).length).toBe(0);
  });
  it('退款总额与明细不一致 -> refund_total_mismatch', async () => {
    const c = await makeCase({ refund: '999' });
    await svc.inspect(admin());
    const alert = await alertOf('refund_total_mismatch', c.id);
    expect(alert!.severity).toBe('WARNING');
    expect(alert!.status).toBe('OPEN');
  });
  it('缺少明细 -> items_missing', async () => {
    const c = await makeCase({ items: [] });
    await svc.inspect(admin());
    expect(await alertOf('items_missing', c.id)).toBeTruthy();
  });
  it('售后数量超订单 -> item_quantity_invalid', async () => {
    const c = await makeCase({ items: [{ quantity: 99, refund: '50' }] });
    await svc.inspect(admin());
    expect(await alertOf('item_quantity_invalid', c.id)).toBeTruthy();
  });
  it('换货已完成无补发采购单 -> replacement_purchase_missing CRITICAL', async () => {
    const c = await makeCase({ type: 'EXCHANGE', status: 'COMPLETED' });
    await svc.inspect(admin());
    const alert = await alertOf('replacement_purchase_missing', c.id);
    expect(alert!.severity).toBe('CRITICAL');
  });
  it('WooCommerce 同步失败 -> woocommerce_sync_failed', async () => {
    const c = await makeCase({ syncStatus: 'FAILED' });
    await svc.inspect(admin());
    expect(await alertOf('woocommerce_sync_failed', c.id)).toBeTruthy();
  });
  it('有退款 ID 但同步失败 -> refund_status_contradiction', async () => {
    const c = await makeCase({ syncStatus: 'FAILED', refundId: `wc-${suffix}` });
    await svc.inspect(admin());
    expect(await alertOf('refund_status_contradiction', c.id)).toBeTruthy();
  });
  it('售后相关死信任务 -> outbox_dead', async () => {
    const c = await makeCase();
    await prisma.outboxTask.create({ data: { tenantId: ids.tenantId, topic: 'woocommerce.after_sales.updated', idempotencyKey: `${c.id}:reviewed`, payload: { afterSalesCaseId: c.id }, status: 'DEAD', lastError: '同步失败' } });
    await svc.inspect(admin());
    expect(await alertOf('outbox_dead', c.id)).toBeTruthy();
  });
  it('指纹幂等：重复巡检不重复创建告警', async () => {
    const c = await makeCase({ refund: '888' });
    await svc.inspect(admin());
    const before = await prisma.inventoryAlert.count({ where: { tenantId: ids.tenantId, type: `${PREFIX}refund_total_mismatch`, fingerprint: { contains: c.id } } });
    await svc.inspect(admin());
    const after = await prisma.inventoryAlert.count({ where: { tenantId: ids.tenantId, type: `${PREFIX}refund_total_mismatch`, fingerprint: { contains: c.id } } });
    expect(after).toBe(before);
    expect(before).toBe(1);
  });
});

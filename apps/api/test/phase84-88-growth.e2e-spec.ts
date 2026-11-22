// SupplyBridge (c) 2026 www.djkz.top | 开发者: 微信 XTZDDJ / QQ 248197309 / admin@djkz.top
// 第八十四至八十八阶段新增能力 e2e：计费/自助开通/限额、利润报表/导出、运费模板、智能定价、
// 通知渠道分发、物流轨迹聚合、供应商评分、API Key 轮换风控。实库验证（dev PostgreSQL）。
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PrismaClient, Prisma } from '@prisma/client';
import { BadRequestException, ForbiddenException } from '@nestjs/common';
import { randomBytes, scryptSync } from 'node:crypto';
import { BillingService } from '../src/billing/billing.service';
import { PasswordService } from '../src/auth/password.service';
import { ReportsService } from '../src/reports/reports.service';
import { FreightService } from '../src/freight/freight.service';
import { PricingService } from '../src/pricing/pricing.service';
import { NotificationsService, type NotificationTransport } from '../src/notifications/notifications.service';
import { LogisticsService } from '../src/logistics/logistics.service';
import { InsightsService } from '../src/insights/insights.service';
import { SecurityService } from '../src/security/security.service';

const prisma = new PrismaClient();
const D = (v: string | number) => new Prisma.Decimal(v);
const suffix = `${Date.now()}-${randomBytes(2).toString('hex')}`;
const ids: Record<string, string> = {};
const extraTenantIds: string[] = [];
const extraUserEmails: string[] = [];

const passwords = new PasswordService();
const billing = new BillingService(prisma as never, passwords);
const reports = new ReportsService(prisma as never);
const freight = new FreightService(prisma as never);
const pricing = new PricingService(prisma as never, freight);
const notifications = new NotificationsService(prisma as never);
const logistics = new LogisticsService(prisma as never);
const insights = new InsightsService(prisma as never);
const security = new SecurityService(prisma as never);

beforeAll(async () => {
  const tenant = await prisma.tenant.create({ data: { name: `Growth-${suffix}`, status: 'ACTIVE' } });
  ids.tenantId = tenant.id;
  const store = await prisma.store.create({ data: { tenantId: tenant.id, platform: 'WOOCOMMERCE', externalId: `st-${suffix}`, name: '商城', webhookSecret: 's', apiKey: 'old-key' } });
  ids.storeId = store.id;
  const supplier = await prisma.supplier.create({ data: { tenantId: tenant.id, code: `sup-${suffix}`, name: '供应商' } });
  ids.supplierId = supplier.id;
  const sp = await prisma.supplierProduct.create({ data: { tenantId: tenant.id, supplierId: supplier.id, externalProductId: `sp-${suffix}`, title: '供货', costPrice: D('35'), currency: 'CNY' } });
  ids.supplierProductId = sp.id;
  const product = await prisma.product.create({ data: { tenantId: tenant.id, storeId: store.id, externalId: `p-${suffix}`, title: '商品', skus: { create: { tenantId: tenant.id, externalSku: `sku-${suffix}` } } }, include: { skus: true } });
  ids.skuId = product.skus[0].id;
  const mapping = await prisma.productMapping.create({ data: { tenantId: tenant.id, skuId: ids.skuId, supplierProductId: sp.id } });
  ids.mappingId = mapping.id;
  const order = await prisma.order.create({ data: { tenantId: tenant.id, storeId: store.id, externalOrderId: `o-${suffix}`, status: 'PAID', totalSaleAmount: D('5000') } });
  ids.orderId = order.id;
  const item = await prisma.orderItem.create({ data: { tenantId: tenant.id, orderId: order.id, skuId: ids.skuId, quantity: 100, salePrice: D('50'), titleSnapshot: '快照', lineTotal: D('5000') } });
  ids.orderItemId = item.id;
  const frozenAt = new Date(Date.now() - 20 * 3600 * 1000);
  const po = await prisma.purchaseOrder.create({ data: { tenantId: tenant.id, orderId: order.id, supplierId: supplier.id, status: 'SHIPPED', totalCost: D('3500'), frozenAt, shippedAt: new Date() } });
  ids.poId = po.id;
  await prisma.purchaseOrderItem.create({ data: { tenantId: tenant.id, purchaseOrderId: po.id, orderItemId: item.id, supplierProductId: sp.id, quantity: 100, costPrice: D('35'), currency: 'CNY', lineCost: D('3500') } });
  const shipment = await prisma.shipment.create({ data: { tenantId: tenant.id, purchaseOrderId: po.id, carrier: '顺丰', trackingNumber: `SF-${suffix}`, status: 'SHIPPED', shippedAt: frozenAt } });
  ids.shipmentId = shipment.id;
  const salt = randomBytes(8).toString('hex');
  const user = await prisma.user.create({ data: { email: `growth-${suffix}@demo.test`, name: '商家', status: 'ACTIVE', passwordHash: `scrypt$${salt}$${scryptSync('Pass123456', salt, 64).toString('hex')}` } });
  ids.userId = user.id;
});

afterAll(async () => {
  const t = ids.tenantId;
  await prisma.trackingEvent.deleteMany({ where: { tenantId: t } });
  await prisma.notificationLog.deleteMany({ where: { tenantId: t } });
  await prisma.notificationChannel.deleteMany({ where: { tenantId: t } });
  await prisma.freightTemplate.deleteMany({ where: { tenantId: t } });
  await prisma.tenantSubscription.deleteMany({ where: { tenantId: t } });
  await prisma.shipment.deleteMany({ where: { tenantId: t } });
  await prisma.purchaseOrderItem.deleteMany({ where: { tenantId: t } });
  await prisma.purchaseOrder.deleteMany({ where: { tenantId: t } });
  await prisma.orderItem.deleteMany({ where: { tenantId: t } });
  await prisma.order.deleteMany({ where: { tenantId: t } });
  await prisma.productMapping.deleteMany({ where: { tenantId: t } });
  await prisma.productSku.deleteMany({ where: { tenantId: t } });
  await prisma.product.deleteMany({ where: { tenantId: t } });
  await prisma.supplierProduct.deleteMany({ where: { tenantId: t } });
  await prisma.supplier.deleteMany({ where: { tenantId: t } });
  await prisma.store.deleteMany({ where: { tenantId: t } });
  await prisma.auditLog.deleteMany({ where: { tenantId: t } });
  await prisma.tenant.deleteMany({ where: { id: t } });
  await prisma.user.deleteMany({ where: { id: ids.userId } });
  for (const et of extraTenantIds) {
    await prisma.tenantSubscription.deleteMany({ where: { tenantId: et } });
    await prisma.order.deleteMany({ where: { tenantId: et } });
    await prisma.store.deleteMany({ where: { tenantId: et } });
    await prisma.tenantMember.deleteMany({ where: { tenantId: et } });
    await prisma.tenant.deleteMany({ where: { id: et } });
  }
  await prisma.user.deleteMany({ where: { email: { in: extraUserEmails } } });
  await prisma.subscriptionPlan.deleteMany({ where: { code: { in: [`TINY-${suffix}`] } } });
  await prisma.$disconnect();
});

describe('计费与自助开通', () => {
  it('幂等初始化默认套餐', async () => {
    const plans = await billing.ensureDefaultPlans();
    const codes = plans.map((p) => p.code);
    expect(codes).toContain('FREE');
    expect(codes).toContain('BASIC');
    expect(codes).toContain('PRO');
  });
  it('自助开通创建试用租户+订阅', async () => {
    const email = `onboard-${suffix}@demo.test`;
    extraUserEmails.push(email);
    const r = await billing.onboard({ email, password: 'Pass123456', tenantName: `自助-${suffix}` });
    extraTenantIds.push(r.tenantId);
    ids.onboardTenantId = r.tenantId;
    const sub = await billing.getSubscription(r.tenantId);
    expect(sub?.status).toBe('TRIALING');
    expect(sub?.plan.code).toBe('FREE');
  });
  it('重复邮箱拒绝', async () => {
    await expect(billing.onboard({ email: `onboard-${suffix}@demo.test`, password: 'Pass123456', tenantName: 'x' })).rejects.toBeInstanceOf(BadRequestException);
  });
  it('商城限额：FREE 仅 1 店', async () => {
    const t = ids.onboardTenantId;
    await billing.assertStoreQuota(t); // 0 店通过
    await prisma.store.create({ data: { tenantId: t, platform: 'WOOCOMMERCE', externalId: `s1-${suffix}`, name: '店1' } });
    await expect(billing.assertStoreQuota(t)).rejects.toBeInstanceOf(ForbiddenException);
  });
  it('单量限额：自定义 TINY 套餐 1 单', async () => {
    const t = ids.onboardTenantId;
    await billing.createPlan({ code: `TINY-${suffix}`, name: '极小', maxStores: 5, maxMonthlyOrders: 1 });
    await billing.assignPlan(t, `TINY-${suffix}`, 30, 'ACTIVE');
    const store = await prisma.store.findFirst({ where: { tenantId: t } });
    await prisma.order.create({ data: { tenantId: t, storeId: store!.id, externalOrderId: `q-${suffix}`, status: 'PAID' } });
    await expect(billing.assertOrderQuota(t)).rejects.toBeInstanceOf(ForbiddenException);
  });
  it('续费顺延周期', async () => {
    const t = ids.onboardTenantId;
    const before = await billing.getSubscription(t);
    const after = await billing.renew(t, 30);
    expect(after.currentPeriodEnd.getTime()).toBeGreaterThan(before!.currentPeriodEnd.getTime());
    expect(after.status).toBe('ACTIVE');
  });
  it('到期治理置 PAST_DUE', async () => {
    const t = ids.onboardTenantId;
    await prisma.tenantSubscription.update({ where: { tenantId: t }, data: { currentPeriodEnd: new Date(Date.now() - 86400000) } });
    const r = await billing.expireOverdue();
    expect(r.expired).toBeGreaterThanOrEqual(1);
    const sub = await billing.getSubscription(t);
    expect(sub?.status).toBe('PAST_DUE');
  });
  it('无订阅记录的历史租户不计量', async () => {
    await billing.assertStoreQuota(ids.tenantId);
    await billing.assertOrderQuota(ids.tenantId);
  });
});

describe('利润报表与导出', () => {
  it('汇总：销售5000 成本3500 毛利1500 毛利率0.3', async () => {
    const s = await reports.summary(ids.tenantId, {});
    expect(s.orderCount).toBe(1);
    expect(s.saleTotal).toBe(5000);
    expect(s.costTotal).toBe(3500);
    expect(s.grossProfit).toBe(1500);
    expect(s.marginRate).toBe(0.3);
  });
  it('按店/按品/趋势一致', async () => {
    const byStore = await reports.byStore(ids.tenantId, {});
    expect(byStore[0].grossProfit).toBe(1500);
    const byProduct = await reports.byProduct(ids.tenantId, {});
    expect(byProduct[0].grossProfit).toBe(1500);
    const ts = await reports.timeseries(ids.tenantId, {});
    expect(ts.length).toBe(1);
    expect(ts[0].grossProfit).toBe(1500);
  });
  it('CSV 导出含表头与数据', async () => {
    const csv = await reports.exportCsv(ids.tenantId, 'orders', {});
    expect(csv.split('\n')[0]).toContain('externalOrderId');
    expect(csv).toContain(`o-${suffix}`);
    const pcsv = await reports.exportCsv(ids.tenantId, 'products', {});
    expect(pcsv.split('\n')[0]).toContain('grossProfit');
  });
});

describe('运费模板与精算', () => {
  it('首重续重/包邮/偏远计算', async () => {
    const t = await freight.create(ids.tenantId, { name: `默认-${suffix}`, isDefault: true, firstWeight: 1, firstPrice: 8, additionalWeight: 1, additionalPrice: 2, freeShippingThreshold: 100, remoteSurcharge: 5 });
    ids.freightId = t.id;
    expect(freight.compute(t, { weight: 3 })).toBe(12);
    expect(freight.compute(t, { weight: 3, remote: true })).toBe(17);
    expect(freight.compute(t, { weight: 3, orderAmount: 100 })).toBe(0);
    const est = await freight.estimate(ids.tenantId, { weight: 3 });
    expect(est.freight).toBe(12);
  });
});

describe('智能定价', () => {
  it('反算零售价 (35+0)/(1-0.3)=50', async () => {
    const r = await pricing.suggest(ids.tenantId, { costPrice: 35, targetMarginRate: 0.3, freightOverride: 0 });
    expect(r.suggestedRetailPrice).toBe(50);
    expect(r.expectedProfit).toBe(15);
  });
  it('非法毛利率拒绝', async () => {
    await expect(pricing.suggest(ids.tenantId, { costPrice: 35, targetMarginRate: 1 })).rejects.toBeInstanceOf(BadRequestException);
  });
  it('单条写回映射 + 批量 + 漂移检测', async () => {
    const r = await pricing.suggestForMapping(ids.tenantId, ids.mappingId, 0.3, { freightOverride: 0 });
    expect(r.suggestedRetailPriceStored).toBe(50);
    const batch = await pricing.batchSuggest(ids.tenantId, { targetMarginRate: 0.3 });
    expect(batch.updated).toBeGreaterThanOrEqual(1);
    await prisma.supplierProduct.update({ where: { id: ids.supplierProductId }, data: { costPrice: D('45') } });
    const drift = await pricing.priceDrift(ids.tenantId, 0.01);
    expect(drift.driftCount).toBeGreaterThanOrEqual(1);
    expect(drift.items[0].direction).toBe('UP');
    await prisma.supplierProduct.update({ where: { id: ids.supplierProductId }, data: { costPrice: D('35') } });
  });
});

describe('通知渠道分发', () => {
  it('全订阅渠道收到事件并写 SENT 日志', async () => {
    const c = await notifications.create(ids.tenantId, { type: 'WEBHOOK', name: `hook-${suffix}`, target: 'https://example.invalid/hook', events: [] });
    ids.channelId = c.id;
    const r = await notifications.dispatch(ids.tenantId, 'inventory.low', { skuId: ids.skuId });
    expect(r.delivered).toBe(1);
    const logs = await notifications.logs(ids.tenantId);
    expect(logs[0].status).toBe('SENT');
  });
  it('未订阅事件跳过', async () => {
    await notifications.create(ids.tenantId, { type: 'EMAIL', name: `mail-${suffix}`, target: 'a@b.c', events: ['other.event'] });
    const r = await notifications.dispatch(ids.tenantId, 'inventory.low', {});
    expect(r.delivered).toBe(1); // 仅全订阅渠道
  });
  it('传输失败写 FAILED 且不抛', async () => {
    const failing: NotificationTransport = { send: async () => { throw new Error('boom'); } };
    const svc = new NotificationsService(prisma as never, failing);
    const r = await svc.dispatch(ids.tenantId, 'inventory.low', {});
    expect(r.results.some((x) => x.status === 'FAILED')).toBe(true);
  });
});

describe('物流轨迹聚合', () => {
  it('刷新落库4段且幂等', async () => {
    const r1 = await logistics.refresh(ids.tenantId, ids.shipmentId);
    expect(r1.inserted).toBe(4);
    const r2 = await logistics.refresh(ids.tenantId, ids.shipmentId);
    expect(r2.inserted).toBe(0);
    expect(r2.total).toBe(4);
    const s = await prisma.shipment.findUnique({ where: { id: ids.shipmentId } });
    expect(s?.status).toBe('DELIVERED');
  });
});

describe('供应商评分与风控', () => {
  it('评分卡输出分数与等级', async () => {
    const card = await insights.supplierScorecard(ids.tenantId);
    const mine = card.find((c) => c.supplierId === ids.supplierId);
    expect(mine).toBeTruthy();
    expect(typeof mine!.score).toBe('number');
    expect(['A', 'B', 'C', 'D']).toContain(mine!.grade);
  });
  it('API Key 轮换旧键失效+审计', async () => {
    const r = await security.rotateStoreApiKey(ids.tenantId, ids.storeId, ids.userId);
    expect(r.apiKey).not.toBe('old-key');
    const s = await prisma.store.findUnique({ where: { id: ids.storeId } });
    expect(s?.apiKey).toBe(r.apiKey);
    const trail = await security.auditTrail(ids.tenantId);
    expect(trail.some((a) => a.action === 'store.api_key_rotated')).toBe(true);
    const fresh = await security.assertApiKeyFresh(ids.tenantId, ids.storeId, 90);
    expect(fresh.fresh).toBe(true);
  });
});
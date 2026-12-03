// SupplyBridge (c) 2026 www.djkz.top | 开发者: 微信 XTZDDJ / QQ 248197309 / admin@djkz.top
// 第九十一/九十二阶段 e2e：死信人工重放守卫、开放 API Key 鉴权/吊销、事件订阅 HMAC 分发、
// 评分联动铺货优先级。实库验证（dev PostgreSQL），队列用桩（真实入队由 outbox 域测试覆盖）。
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { PrismaClient, Prisma } from '@prisma/client';
import { ForbiddenException, UnauthorizedException } from '@nestjs/common';
import { createHmac, randomBytes } from 'node:crypto';
import { OutboxRecoveryService } from '../src/queues/outbox-recovery.service';
import { OpenApiService } from '../src/openapi/openapi.service';
import { OpenApiKeyGuard } from '../src/openapi/openapi-key.guard';
import { NotificationsService } from '../src/notifications/notifications.service';
import { InsightsService } from '../src/insights/insights.service';
import type { AccessTokenPayload } from '../src/auth/auth.types';

const prisma = new PrismaClient();
const D = (v: string | number) => new Prisma.Decimal(v);
const suffix = `${Date.now()}-${randomBytes(2).toString('hex')}`;
const ids: Record<string, string> = {};

const enqueue = vi.fn(async () => undefined);
const queueStub = { enqueue, inspectJob: vi.fn() } as never;
const recovery = new OutboxRecoveryService(prisma as never, queueStub);
const openapi = new OpenApiService(prisma as never);
const guard = new OpenApiKeyGuard(prisma as never);
const notifications = new NotificationsService(prisma as never);
const insights = new InsightsService(prisma as never);

const actorId = '00000000-0000-4000-8000-000000000001';
const admin = () => ({ sub: ids.actorUserId ?? actorId, email: 'a@b.c', membershipId: 'm', tenantId: ids.tenantId, role: 'MERCHANT_ADMIN', supplierId: null, jti: 'j' }) as AccessTokenPayload;

const mkTask = (data: Partial<Prisma.OutboxTaskUncheckedCreateInput> = {}) =>
  prisma.outboxTask.create({
    data: {
      tenantId: ids.tenantId, topic: 'inventory.sync', idempotencyKey: `k-${randomBytes(4).toString('hex')}`,
      status: 'DEAD', attempts: 10, lastError: 'boom', ...data,
    },
  });

beforeAll(async () => {
  const actor = await prisma.user.create({ data: { email: `openapi-actor-${suffix}@demo.test`, name: '管理员', status: 'ACTIVE', passwordHash: 'x' } });
  ids.actorUserId = actor.id;
  const tenant = await prisma.tenant.create({ data: { name: `OpenApi-${suffix}`, status: 'ACTIVE' } });
  ids.tenantId = tenant.id;
  const store = await prisma.store.create({ data: { tenantId: tenant.id, platform: 'WOOCOMMERCE', externalId: `st-${suffix}`, name: '商城', webhookSecret: 's' } });
  ids.storeId = store.id;
  const supplier = await prisma.supplier.create({ data: { tenantId: tenant.id, code: `sup-${suffix}`, name: '供应商' } });
  ids.supplierId = supplier.id;
  await prisma.supplierProduct.create({ data: { tenantId: tenant.id, supplierId: supplier.id, externalProductId: `sp-${suffix}`, title: '供货A', costPrice: D('35') } });
  await prisma.supplierProduct.create({ data: { tenantId: tenant.id, supplierId: supplier.id, externalProductId: `sp2-${suffix}`, title: '供货B', costPrice: D('20') } });
  const order = await prisma.order.create({ data: { tenantId: tenant.id, storeId: store.id, externalOrderId: `o-${suffix}`, status: 'PAID', totalSaleAmount: D('100'), customerRef: 'PRIVATE-REF' } });
  ids.orderId = order.id;
  const po = await prisma.purchaseOrder.create({ data: { tenantId: tenant.id, orderId: order.id, supplierId: supplier.id, status: 'ACCEPTED', totalCost: D('35') } });
  ids.poId = po.id;
});

afterAll(async () => {
  const t = ids.tenantId;
  await prisma.outboxTask.deleteMany({ where: { tenantId: t } });
  await prisma.openApiDelivery.deleteMany({ where: { tenantId: t } });
  await prisma.eventSubscription.deleteMany({ where: { tenantId: t } });
  await prisma.openApiKey.deleteMany({ where: { tenantId: t } });
  await prisma.notificationLog.deleteMany({ where: { tenantId: t } });
  await prisma.notificationChannel.deleteMany({ where: { tenantId: t } });
  await prisma.purchaseOrder.deleteMany({ where: { tenantId: t } });
  await prisma.order.deleteMany({ where: { tenantId: t } });
  await prisma.supplierProduct.deleteMany({ where: { tenantId: t } });
  await prisma.supplier.deleteMany({ where: { tenantId: t } });
  await prisma.store.deleteMany({ where: { tenantId: t } });
  await prisma.auditLog.deleteMany({ where: { tenantId: t } });
  await prisma.tenant.deleteMany({ where: { id: t } });
  await prisma.user.deleteMany({ where: { id: ids.actorUserId } });
  await prisma.$disconnect();
  vi.unstubAllGlobals();
  delete process.env.NOTIFICATIONS_LIVE;
});

describe('死信人工重放', () => {
  it('普通死信：原子抢占→attempts重置→重新入队+审计', async () => {
    const task = await mkTask();
    enqueue.mockClear();
    const r = await recovery.replayDead(admin(), task.id);
    expect(r.action).toBe('REQUEUED');
    expect(r.reason).toBe('DEAD_REPLAYED');
    expect(enqueue).toHaveBeenCalledWith(task.id);
    const after = await prisma.outboxTask.findUniqueOrThrow({ where: { id: task.id } });
    expect(after.status).toBe('ENQUEUED');
    expect(after.attempts).toBe(0);
    expect(after.lastError).toBeNull();
    const audit = await prisma.auditLog.findFirst({ where: { tenantId: ids.tenantId, action: 'outbox.dead_replayed', targetId: task.id } });
    expect(audit).not.toBeNull();
  });

  it('外部调用结果不明确：阻止重放，须先走采购核实', async () => {
    const task = await mkTask({ externalCallStartedAt: new Date(), externalCallCompletedAt: null });
    const r = await recovery.replayDead(admin(), task.id);
    expect(r.action).toBe('BLOCKED');
    expect(r.reason).toBe('DEAD_AMBIGUOUS_EXTERNAL');
    const after = await prisma.outboxTask.findUniqueOrThrow({ where: { id: task.id } });
    expect(after.status).toBe('DEAD');
  });

  it('采购已终态：阻止重放', async () => {
    const task = await mkTask({ topic: 'supplier.purchase_order.created', idempotencyKey: ids.poId });
    const r = await recovery.replayDead(admin(), task.id);
    expect(r.action).toBe('BLOCKED');
    expect(r.reason).toBe('PURCHASE_TERMINAL');
  });

  it('非 DEAD 状态 / 员工与供应商角色 拒绝', async () => {
    const task = await mkTask({ status: 'COMPLETED' });
    expect((await recovery.replayDead(admin(), task.id)).reason).toBe('NOT_DEAD');
    const dead = await mkTask();
    await expect(recovery.replayDead({ ...admin(), role: 'MERCHANT_STAFF' }, dead.id)).rejects.toBeInstanceOf(ForbiddenException);
    await expect(recovery.replayDead({ ...admin(), role: 'SUPPLIER_USER' }, dead.id)).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('死信清单标注不明确外呼', async () => {
    const list = await recovery.listDead(admin());
    expect(list.records.length).toBeGreaterThan(0);
    expect(list.records.some((r) => r.ambiguousExternalCall)).toBe(true);
  });

  it('入队失败：如实记录不明确结果，不伪装成功', async () => {
    const task = await mkTask();
    enqueue.mockRejectedValueOnce(new Error('redis down'));
    const r = await recovery.replayDead(admin(), task.id);
    expect(r.action).toBe('BLOCKED');
    expect(r.reason).toBe('JOB_QUERY_FAILED');
    const after = await prisma.outboxTask.findUniqueOrThrow({ where: { id: task.id } });
    expect(after.lastError).toContain('结果不明确');
  });
});

describe('开放 API Key', () => {
  let plainKey = '';
  let keyId = '';

  const ctx = (headers: Record<string, string>) => ({
    switchToHttp: () => ({ getRequest: () => ({ headers }) }),
  }) as never;

  it('创建返回明文一次，库中只存哈希', async () => {
    const r = await openapi.createKey(ids.tenantId, 'ERP 对接');
    plainKey = r.apiKey;
    keyId = r.id;
    expect(plainKey.startsWith('sb_')).toBe(true);
    const row = await prisma.openApiKey.findUniqueOrThrow({ where: { id: keyId } });
    expect(row.keyHash).not.toBe(plainKey);
    const list = await openapi.listKeys(ids.tenantId);
    expect(JSON.stringify(list)).not.toContain(plainKey);
  });

  it('有效 Key 通过守卫并绑定租户；非法/缺失拒绝', async () => {
    expect(await guard.canActivate(ctx({ 'x-api-key': plainKey }))).toBe(true);
    await expect(guard.canActivate(ctx({}))).rejects.toBeInstanceOf(UnauthorizedException);
    await expect(guard.canActivate(ctx({ 'x-api-key': 'sb_invalid' }))).rejects.toBeInstanceOf(UnauthorizedException);
  });

  it('数据出口租户隔离且不泄露客户隐私字段', async () => {
    const orders = await openapi.orders(ids.tenantId);
    expect(orders.length).toBe(1);
    expect(JSON.stringify(orders)).not.toContain('PRIVATE-REF');
    const pos = await openapi.purchaseOrders(ids.tenantId);
    expect(pos.length).toBe(1);
  });

  it('吊销立即失效', async () => {
    await openapi.revokeKey(ids.tenantId, keyId);
    await expect(guard.canActivate(ctx({ 'x-api-key': plainKey }))).rejects.toBeInstanceOf(UnauthorizedException);
  });
});

describe('事件订阅分发', () => {
  it('非 https 拒绝；创建返回 secret', async () => {
    await expect(openapi.createSubscription(ids.tenantId, { url: 'http://x/cb' })).rejects.toThrow();
    const sub = await openapi.createSubscription(ids.tenantId, { url: 'https://example.test/cb', events: ['order.paid'] });
    ids.subId = sub.id;
    expect(sub.secret.length).toBeGreaterThan(20);
  });

  it('离线门控：如实记录 OFFLINE_RECORDED，不外呼不伪装送达', async () => {
    delete process.env.NOTIFICATIONS_LIVE;
    const f = vi.fn();
    vi.stubGlobal('fetch', f);
    const r = await notifications.dispatch(ids.tenantId, 'order.paid', { orderId: ids.orderId });
    expect(f).not.toHaveBeenCalled();
    expect(r.subscriptions[0].status).toBe('OFFLINE_RECORDED');
    const log = await prisma.openApiDelivery.findFirst({ where: { tenantId: ids.tenantId, subscriptionId: ids.subId } });
    expect(log?.status).toBe('OFFLINE_RECORDED');
  });

  it('live 模式：HMAC 签名可验证；事件过滤生效', async () => {
    process.env.NOTIFICATIONS_LIVE = '1';
    const sub = await prisma.eventSubscription.findUniqueOrThrow({ where: { id: ids.subId } });
    const f = vi.fn(async () => ({ ok: true, status: 200 }));
    vi.stubGlobal('fetch', f);
    await notifications.dispatch(ids.tenantId, 'order.paid', { orderId: ids.orderId });
    expect(f).toHaveBeenCalledTimes(1);
    const [url, init] = f.mock.calls[0] as unknown as [string, { headers: Record<string, string>; body: string }];
    expect(url).toBe('https://example.test/cb');
    const ts = init.headers['X-SB-Timestamp'];
    const expectSig = createHmac('sha256', sub.secret).update(`${ts}.${init.body}`, 'utf8').digest('hex');
    expect(init.headers['X-SB-Signature']).toBe(expectSig);
    // 未订阅的事件不分发
    f.mockClear();
    await notifications.dispatch(ids.tenantId, 'inventory.low', {});
    expect(f).not.toHaveBeenCalled();
  });

  it('回调失败如实记录 FAILED', async () => {
    process.env.NOTIFICATIONS_LIVE = '1';
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: false, status: 500 })));
    const r = await notifications.dispatch(ids.tenantId, 'order.paid', {});
    expect(r.subscriptions[0].status).toBe('FAILED');
    delete process.env.NOTIFICATIONS_LIVE;
  });
});

describe('评分联动铺货优先级', () => {
  it('供货商品按供应商评分降序、同分按进货价升序', async () => {
    const list = await insights.listingPriority(ids.tenantId);
    expect(list.length).toBe(2);
    expect(list[0].title).toBe('供货B'); // 同分（无采购记录=100），价低优先
    expect(list[0].supplierScore).toBeGreaterThanOrEqual(list[1].supplierScore);
    expect(list[0].supplierGrade).toBe('A');
  });
});
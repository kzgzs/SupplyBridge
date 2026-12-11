// SupplyBridge (c) 2026 www.djkz.top | 开发者: 微信 XTZDDJ / QQ 248197309 / admin@djkz.top
// 平台运营增强 e2e：租户管理（停用/备注/期限/删除+守卫）、支付网关后台配置、租户自助购买+沙箱确认、自定义渠道配置与导入。
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

vi.hoisted(() => {
  process.env.PAYMENTS_SANDBOX = '1';
  process.env.PAYMENTS_SANDBOX_SECRET = 'test-sandbox';
  process.env.OAUTH_CREDENTIALS_KEY = Buffer.from('0123456789abcdef0123456789abcdef').toString('base64');
});

import { PrismaClient } from '@prisma/client';
import { BadRequestException, ForbiddenException } from '@nestjs/common';
import { randomBytes } from 'node:crypto';
import { PlatformService } from '../src/platform/platform.service';
import { PaymentsService } from '../src/payments/payments.service';
import { BillingService } from '../src/billing/billing.service';
import { PasswordService } from '../src/auth/password.service';
import { CustomChannelService } from '../src/channels/custom-channel.service';

const prisma = new PrismaClient();
const suffix = `${Date.now()}-${randomBytes(2).toString('hex')}`;
const ids: Record<string, string> = {};
const billing = new BillingService(prisma as never, new PasswordService());
const payments = new PaymentsService(prisma as never, billing);
const platform = new PlatformService(prisma as never, { client: {} } as never, new PasswordService(), { sendMail: async () => undefined } as never);
const customChannel = new CustomChannelService(prisma as never);

beforeAll(async () => {
  await billing.ensureDefaultPlans();
  const actor = await prisma.user.create({ data: { email: `actor-${suffix}@test.local`, passwordHash: 'x', status: 'ACTIVE' } });
  ids.actorId = actor.id;
  const created = await platform.createTenant(
    { tenantName: `Ops租户${suffix}`, adminEmail: `ops-${suffix}@test.local`, adminPassword: 'Passw0rd!2345' },
    ids.actorId,
  );
  ids.tenantId = created.tenant.id;
  ids.userId = created.admin.id;
});

afterAll(async () => {
  // 还原平台级状态，避免影响其它测试文件
  const setting = await prisma.platformSetting.findFirst();
  if (setting) await prisma.platformSetting.update({ where: { id: setting.id }, data: { paymentsSandbox: null } });
  await prisma.paymentGatewayConfig.deleteMany({});
  await prisma.customChannelConfig.deleteMany({ where: { tenantId: ids.tenantId } });
  await prisma.paymentTransaction.deleteMany({ where: { tenantId: ids.tenantId } });
  await prisma.tenantSubscription.deleteMany({ where: { tenantId: ids.tenantId } });
  await prisma.tenant.deleteMany({ where: { id: ids.tenantId } });
  await prisma.user.deleteMany({ where: { id: { in: [ids.userId, ids.actorId] } } });
  await prisma.$disconnect();
});

describe('租户管理', () => {
  it('列表含备注与订阅信息', async () => {
    const list = await platform.listTenants();
    const row = list.find((t) => t.id === ids.tenantId);
    expect(row).toBeTruthy();
    expect(row!.adminNote).toBe('');
  });
  it('备注保存 + 停用/启用联动订阅', async () => {
    await platform.updateTenantNote(ids.tenantId, '重点客户', ids.actorId);
    const list = await platform.listTenants();
    expect(list.find((t) => t.id === ids.tenantId)!.adminNote).toBe('重点客户');
    await platform.adjustServicePeriod(ids.tenantId, 30, 'FREE', ids.actorId);
    await platform.updateTenantStatus(ids.tenantId, 'SUSPENDED', ids.actorId);
    const sub = await prisma.tenantSubscription.findUnique({ where: { tenantId: ids.tenantId } });
    expect(sub!.status).toBe('SUSPENDED');
    await platform.updateTenantStatus(ids.tenantId, 'ACTIVE', ids.actorId);
    const sub2 = await prisma.tenantSubscription.findUnique({ where: { tenantId: ids.tenantId } });
    expect(sub2!.status).toBe('ACTIVE');
  });
  it('服务期限加减', async () => {
    const before = await prisma.tenantSubscription.findUnique({ where: { tenantId: ids.tenantId } });
    const r = await platform.adjustServicePeriod(ids.tenantId, 10, undefined, ids.actorId);
    expect(r.currentPeriodEnd.getTime()).toBe(before!.currentPeriodEnd.getTime() + 10 * 86400000);
    const r2 = await platform.adjustServicePeriod(ids.tenantId, -10, undefined, ids.actorId);
    expect(r2.currentPeriodEnd.getTime()).toBe(before!.currentPeriodEnd.getTime());
    await expect(platform.adjustServicePeriod(ids.tenantId, 0, undefined, ids.actorId)).rejects.toBeInstanceOf(BadRequestException);
  });
  it('含超管的租户禁止停用/删除', async () => {
    const t = await prisma.tenant.create({ data: { name: `超管租户${suffix}`, status: 'ACTIVE' } });
    const u = await prisma.user.create({ data: { email: `pa-${suffix}@test.local`, passwordHash: 'x', status: 'ACTIVE' } });
    await prisma.tenantMember.create({ data: { tenantId: t.id, userId: u.id, role: 'PLATFORM_ADMIN' } });
    await expect(platform.updateTenantStatus(t.id, 'SUSPENDED', ids.actorId)).rejects.toBeInstanceOf(BadRequestException);
    await expect(platform.deleteTenant(t.id, ids.actorId)).rejects.toBeInstanceOf(BadRequestException);
    await prisma.tenant.delete({ where: { id: t.id } });
    await prisma.user.delete({ where: { id: u.id } });
  });
  it('删除普通租户级联清理', async () => {
    const t = await prisma.tenant.create({ data: { name: `待删租户${suffix}`, status: 'ACTIVE' } });
    const r = await platform.deleteTenant(t.id, ids.actorId);
    expect(r.deleted).toBe(true);
    expect(await prisma.tenant.findUnique({ where: { id: t.id } })).toBeNull();
  });
});

describe('支付网关后台配置 + 租户自助购买', () => {
  it('后台配置 Stripe 凭据 → live；停用渠道 → 拒绝收款', async () => {
    await payments.setAdminConfig('STRIPE', { enabled: true, config: { secretKey: 'sk_test_dummy', webhookSecret: 'whsec_dummy' } });
    const cfg = await payments.adminConfig();
    const stripe = cfg.providers.find((p) => p.provider === 'STRIPE')!;
    expect(stripe.live).toBe(true);
    expect(stripe.fromDb).toBe(true);
    // v1.6.2：超管配置页回显已保存值（该接口仅超管可调）
    expect(stripe.config.secretKey).toBe('sk_test_dummy');
    expect(stripe.config.webhookSecret).toBe('whsec_dummy');
    await payments.setAdminConfig('STRIPE', { enabled: false });
    await expect(payments.createCharge(ids.tenantId, { provider: 'STRIPE', amount: 10 })).rejects.toBeInstanceOf(BadRequestException);
    await payments.setAdminConfig('STRIPE', { enabled: true });
  });
  it('沙箱开关入库优先于环境变量', async () => {
    await payments.setSandbox(false);
    await expect(payments.createCharge(ids.tenantId, { provider: 'ALIPAY', amount: 10 })).rejects.toBeInstanceOf(ForbiddenException);
    await payments.setSandbox(true);
    const r = await payments.providers();
    expect(r.sandbox).toBe(true);
  });
  it('免费套餐直接开通', async () => {
    const r = await payments.purchasePlan(ids.tenantId, { planCode: 'FREE', provider: 'ALIPAY' });
    expect(r.free).toBe(true);
    const sub = await billing.getSubscription(ids.tenantId);
    expect(sub!.plan.code).toBe('FREE');
  });
  it('付费套餐沙箱购买 → 模拟确认 → 自动开通 BASIC', async () => {
    const r = await payments.purchasePlan(ids.tenantId, { planCode: 'BASIC', provider: 'ALIPAY' });
    expect(r.free).toBe(false);
    expect(r.sandbox).toBe(true);
    expect(r.outTradeNo).toBeTruthy();
    const tx = await prisma.paymentTransaction.findUnique({ where: { outTradeNo: r.outTradeNo! } });
    expect(tx!.planCode).toBe('BASIC');
    expect(tx!.serviceDays).toBe(30);
    await payments.sandboxConfirm(ids.tenantId, r.outTradeNo!);
    const sub = await billing.getSubscription(ids.tenantId);
    expect(sub!.plan.code).toBe('BASIC');
    expect(sub!.status).toBe('ACTIVE');
    // 幂等：重复确认不报错
    const again = await payments.sandboxConfirm(ids.tenantId, r.outTradeNo!);
    expect(again.status).toBe('PAID');
  });
  it('沙箱确认拒绝他人单与真实单', async () => {
    const other = await prisma.tenant.create({ data: { name: `他人${suffix}`, status: 'ACTIVE' } });
    const c = await payments.createCharge(other.id, { provider: 'ALIPAY', amount: 5 });
    await expect(payments.sandboxConfirm(ids.tenantId, c.outTradeNo)).rejects.toBeInstanceOf(BadRequestException);
    await prisma.paymentTransaction.deleteMany({ where: { tenantId: other.id } });
    await prisma.tenant.delete({ where: { id: other.id } });
  });
});

describe('自定义供应链渠道配置', () => {
  it('保存配置（Token 加密）+ 未配置时测试报错', async () => {
    const fresh = await prisma.tenant.create({ data: { name: `渠道租户${suffix}`, status: 'ACTIVE' } });
    await expect(customChannel.test(fresh.id)).rejects.toBeInstanceOf(BadRequestException);
    const cfg = await customChannel.saveConfig(fresh.id, { name: '我的供应链站', baseUrl: 'https://supply.example.com/', token: 'tok-123' }, ids.actorId);
    expect(cfg.configured).toBe(true);
    expect(cfg.hasToken).toBe(true);
    expect(cfg.baseUrl).toBe('https://supply.example.com');
    expect(JSON.stringify(cfg)).not.toContain('tok-123');
    const row = await prisma.customChannelConfig.findUnique({ where: { tenantId: fresh.id } });
    expect(row!.tokenEnc).toBeTruthy();
    expect(row!.tokenEnc).not.toContain('tok-123');
    await prisma.tenant.delete({ where: { id: fresh.id } });
  });
  it('非法地址拒绝', async () => {
    await expect(customChannel.saveConfig(ids.tenantId, { name: 'x', baseUrl: 'ftp://bad' }, ids.actorId)).rejects.toBeInstanceOf(BadRequestException);
  });
});
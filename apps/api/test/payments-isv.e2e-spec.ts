// SupplyBridge (c) 2026 www.djkz.top | 开发者: 微信 XTZDDJ / QQ 248197309 / admin@djkz.top
// 支付网关（沙箱门控/验签/退款/订阅续费联动）+ 1688 ISV 第三方模式开关 e2e。
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

vi.hoisted(() => {
  process.env.PAYMENTS_SANDBOX = '1';
  process.env.PAYMENTS_SANDBOX_SECRET = 'test-sandbox';
  process.env.OAUTH_CREDENTIALS_KEY = Buffer.from('0123456789abcdef0123456789abcdef').toString('base64');
});

import { PrismaClient, Prisma } from '@prisma/client';
import { BadRequestException, ForbiddenException } from '@nestjs/common';
import { randomBytes, createHmac } from 'node:crypto';
import { PaymentsService } from '../src/payments/payments.service';
import { verifyStripeSignature, sandboxSignature } from '../src/payments/payment-gateways';
import { IsvService } from '../src/isv/isv.service';
import { BillingService } from '../src/billing/billing.service';
import { PasswordService } from '../src/auth/password.service';

const prisma = new PrismaClient();
const D = (v: string | number) => new Prisma.Decimal(v);
const suffix = `${Date.now()}-${randomBytes(2).toString('hex')}`;
const ids: Record<string, string> = {};
const billing = new BillingService(prisma as never, new PasswordService());
const payments = new PaymentsService(prisma as never, billing);
const isv = new IsvService(prisma as never);

beforeAll(async () => {
  const tenant = await prisma.tenant.create({ data: { name: `Pay-${suffix}`, status: 'ACTIVE' } });
  ids.tenantId = tenant.id;
  await billing.ensureDefaultPlans();
  await billing.assignPlan(tenant.id, 'FREE', 30, 'ACTIVE');
});
afterAll(async () => {
  await prisma.paymentTransaction.deleteMany({ where: { tenantId: ids.tenantId } });
  await prisma.tenantSubscription.deleteMany({ where: { tenantId: ids.tenantId } });
  await prisma.tenant.deleteMany({ where: { id: ids.tenantId } });
  await prisma.platformIsvConfig.deleteMany({});
  await prisma.$disconnect();
});

describe('支付网关', () => {
  it('渠道清单：国内/海外 + Payoneer 不支持结账', async () => {
    const r = await payments.providers();
    const ps = r.providers;
    expect(ps.length).toBe(5);
    expect(ps.find((p) => p.provider === 'WECHAT_PAY')?.region).toBe('CN');
    expect(ps.find((p) => p.provider === 'PAYONEER')?.chargeSupported).toBe(false);
    expect(ps.find((p) => p.provider === 'STRIPE')?.sandboxAvailable).toBe(true);
  });
  it('沙箱创建结账 + 回调验签置 PAID + 订阅续费', async () => {
    const c = await payments.createCharge(ids.tenantId, { provider: 'STRIPE', purpose: 'subscription', amount: 99, currency: 'CNY' });
    expect(c.payUrl).toContain('sandbox://');
    const before = await billing.getSubscription(ids.tenantId);
    const sig = sandboxSignature(c.outTradeNo, 'paid', 'test-sandbox');
    const tx = await payments.handleWebhook('STRIPE', JSON.stringify({ outTradeNo: c.outTradeNo, status: 'paid' }), sig, { outTradeNo: c.outTradeNo, status: 'paid' });
    expect(tx.status).toBe('PAID');
    const after = await billing.getSubscription(ids.tenantId);
    expect(after!.currentPeriodEnd.getTime()).toBeGreaterThan(before!.currentPeriodEnd.getTime());
  });
  it('错误签名拒绝', async () => {
    const c = await payments.createCharge(ids.tenantId, { provider: 'ALIPAY', purpose: 'order', amount: 10 });
    await expect(payments.handleWebhook('ALIPAY', '{}', 'bad-signature', { outTradeNo: c.outTradeNo, status: 'paid' })).rejects.toBeInstanceOf(ForbiddenException);
  });
  it('沙箱微信支付：模拟回调成功不被 V3 密文解析拦截', async () => {
    const c = await payments.createCharge(ids.tenantId, { provider: 'WECHAT_PAY', purpose: 'order', amount: 10 });
    expect(c.sandbox).toBe(true);
    const r = await payments.sandboxConfirm(ids.tenantId, c.outTradeNo);
    expect(r.status).toBe('PAID');
    const tx = await prisma.paymentTransaction.findUnique({ where: { outTradeNo: c.outTradeNo } });
    expect(tx!.status).toBe('PAID');
  });
  it('Payoneer 结账拒绝 + 未开沙箱失败关闭', async () => {
    await expect(payments.createCharge(ids.tenantId, { provider: 'PAYONEER', purpose: 'order', amount: 10 })).rejects.toBeInstanceOf(BadRequestException);
    process.env.PAYMENTS_SANDBOX = '0';
    const closed = new PaymentsService(prisma as never, billing);
    await expect(closed.createCharge(ids.tenantId, { provider: 'STRIPE', purpose: 'order', amount: 10 })).rejects.toBeInstanceOf(ForbiddenException);
    process.env.PAYMENTS_SANDBOX = '1';
  });
  it('沙箱退款 + 非已支付拒绝', async () => {
    const c = await payments.createCharge(ids.tenantId, { provider: 'STRIPE', purpose: 'order', amount: 20 });
    await expect(payments.refund(ids.tenantId, c.outTradeNo)).rejects.toBeInstanceOf(BadRequestException);
    const sig = sandboxSignature(c.outTradeNo, 'paid', 'test-sandbox');
    await payments.handleWebhook('STRIPE', '{}', sig, { outTradeNo: c.outTradeNo, status: 'paid' });
    const r = await payments.refund(ids.tenantId, c.outTradeNo);
    expect(r.status).toBe('REFUNDED');
  });
  it('Stripe 官方验签纯函数', () => {
    const raw = '{"a":1}';
    const t = Math.floor(Date.now() / 1000).toString();
    const v1 = createHmac('sha256', 'whsec').update(`${t}.${raw}`).digest('hex');
    expect(verifyStripeSignature(raw, `t=${t},v1=${v1}`, 'whsec')).toBe(true);
    expect(verifyStripeSignature(raw, `t=${t},v1=deadbeef`, 'whsec')).toBe(false);
    expect(verifyStripeSignature(raw, `t=1,v1=${v1}`, 'whsec')).toBe(false);
  });
});

describe('1688 ISV 第三方模式开关', () => {
  it('默认自用模式 + 开启ISV需appKey', async () => {
    const cfg = await isv.getConfig();
    expect(cfg.mode).toBe('SELF_USE');
    expect(cfg.enabled).toBe(false);
    await expect(isv.setConfig({ mode: 'ISV', enabled: true })).rejects.toBeInstanceOf(BadRequestException);
  });
  it('配置ISV凭据加密 + 一键授权指引', async () => {
    const cfg = await isv.setConfig({ mode: 'ISV', enabled: true, appKey: 'isv-ak', appSecret: 'isv-secret', serviceMarketUrl: 'https://fuwu.1688.com/x' });
    expect(cfg.hasAppSecret).toBe(true);
    expect((cfg as Record<string, unknown>).appSecretEnc).toBeUndefined();
    const guide = await isv.authorizationGuide(ids.tenantId);
    expect(guide.mode).toBe('ISV');
    expect(guide.manualFillRequired).toBe(false);
    expect(guide.authorizeUrl).toContain('client_id=isv-ak');
    const revealed = await isv.revealSecret();
    expect(revealed.appSecret).toBe('isv-secret');
  });
  it('关闭ISV回退手动填写', async () => {
    await isv.setConfig({ mode: 'SELF_USE', enabled: false });
    const guide = await isv.authorizationGuide(ids.tenantId);
    expect(guide.mode).toBe('SELF_USE');
    expect(guide.manualFillRequired).toBe(true);
  });
});
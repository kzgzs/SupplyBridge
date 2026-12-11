// SupplyBridge (c) 2026 www.djkz.top | 开发者: 微信 XTZDDJ / QQ 248197309 / admin@djkz.top
// 第九十四阶段 e2e：微信 V3 / 支付宝 RSA2 真实签名与回调验签（自签 RSA 密钥离线验证，不依赖真商户号）。
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PrismaClient } from '@prisma/client';
import { createCipheriv, createSign, createVerify, generateKeyPairSync, randomBytes } from 'node:crypto';
import { ForbiddenException } from '@nestjs/common';
import { PasswordService } from '../src/auth/password.service';
import { BillingService } from '../src/billing/billing.service';
import { PaymentsService } from '../src/payments/payments.service';

const prisma = new PrismaClient();
// 单跑本文件时根 .env 可能无加密密钥：测试进程内自供一把（仅离线签名测试用）
process.env.OAUTH_CREDENTIALS_KEY ||= randomBytes(32).toString('base64');
const passwords = new PasswordService();
const billing = new BillingService(prisma, passwords);
const payments = new PaymentsService(prisma, billing);

const suffix = randomBytes(3).toString('hex');
const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
const privatePem = privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
const publicPem = publicKey.export({ type: 'spki', format: 'pem' }).toString();
const API_V3_KEY = '0123456789abcdef0123456789abcdef';
const planCode = `P94${suffix.toUpperCase()}`;
let tenantId = '';
const tradeNos: string[] = [];
const realFetch = global.fetch;
let captured: { url: string; init: RequestInit } | null = null;

function rsaSign(msg: string): string {
  return createSign('RSA-SHA256').update(msg).sign(privatePem, 'base64');
}
function rsaVerify(msg: string, sig: string): boolean {
  return createVerify('RSA-SHA256').update(msg).verify(publicPem, sig, 'base64');
}
function encryptResource(obj: unknown, nonce: string, aad: string): string {
  const c = createCipheriv('aes-256-gcm', Buffer.from(API_V3_KEY, 'utf8'), Buffer.from(nonce, 'utf8'));
  c.setAAD(Buffer.from(aad, 'utf8'));
  const enc = Buffer.concat([c.update(JSON.stringify(obj), 'utf8'), c.final()]);
  return Buffer.concat([enc, c.getAuthTag()]).toString('base64');
}

beforeAll(async () => {
  await payments.setSandbox(false);
  const t = await prisma.tenant.create({ data: { name: `支付联调-${suffix}`, status: 'ACTIVE' } });
  tenantId = t.id;
  await prisma.subscriptionPlan.create({ data: { code: planCode, name: '联调套餐', maxStores: 1, maxMonthlyOrders: 10, priceMonthly: 10, currency: 'CNY', isActive: true } });
  await payments.setAdminConfig('WECHAT_PAY', {
    enabled: true,
    config: { mchId: '1900000001', appId: 'wxtestappid', apiV3Key: API_V3_KEY, privateKeyPem: privatePem, serialNo: 'SERIAL001', platformCert: publicPem, notifyUrl: 'https://sb.example/api/v1/payments/webhook/WECHAT_PAY' },
  });
  await payments.setAdminConfig('ALIPAY', {
    enabled: true,
    config: { appId: '2021000000000001', privateKey: privatePem, alipayPublicKey: publicPem, notifyUrl: 'https://sb.example/api/v1/payments/webhook/ALIPAY' },
  });
  await payments.setAdminConfig('PAYPAL', {
    enabled: true,
    config: { clientId: 'pp-client', clientSecret: 'pp-secret', webhookId: 'WH-TEST', baseUrl: 'https://api-m.sandbox.paypal.com' },
  });
});

afterAll(async () => {
  global.fetch = realFetch;
  await prisma.paymentTransaction.deleteMany({ where: { outTradeNo: { in: tradeNos } } });
  await prisma.tenantSubscription.deleteMany({ where: { tenantId } });
  await prisma.tenant.deleteMany({ where: { id: tenantId } });
  await prisma.subscriptionPlan.deleteMany({ where: { code: planCode } });
  await prisma.paymentGatewayConfig.deleteMany({ where: { provider: { in: ['WECHAT_PAY', 'ALIPAY', 'PAYPAL'] } } });
  await payments.setSandbox(null);
  await prisma.$disconnect();
});

describe('微信 V3 签名与回调验签', () => {
  it('Native 下单：请求签名可被商户公钥验证，返回 code_url', async () => {
    global.fetch = (async (url: string, init: RequestInit) => {
      captured = { url: String(url), init };
      return { ok: true, json: async () => ({ code_url: 'weixin://wxpay/bizpayurl?pr=test' }), text: async () => '' } as Response;
    }) as typeof fetch;
    const r = await payments.purchasePlan(tenantId, { planCode, provider: 'WECHAT_PAY' });
    tradeNos.push(r.outTradeNo!);
    expect(r.payUrl).toContain('weixin://');
    expect(captured!.url).toBe('https://api.mch.weixin.qq.com/v3/pay/transactions/native');
    const auth = String((captured!.init.headers as Record<string, string>).Authorization);
    const get = (k: string) => auth.match(new RegExp(`${k}="([^"]+)"`))![1];
    const msg = `POST\n/v3/pay/transactions/native\n${get('timestamp')}\n${get('nonce_str')}\n${captured!.init.body}\n`;
    expect(rsaVerify(msg, get('signature'))).toBe(true);
    expect(auth).toContain('mchid="1900000001"');
    expect(auth).toContain('serial_no="SERIAL001"');
    global.fetch = realFetch;
  });

  it('回调：平台私钥签名+APIv3 解密通过 → 支付单 PAID 且开通套餐；篡改报文拒绝', async () => {
    const outTradeNo = tradeNos[0];
    const nonce = 'nonce1234567';
    const aad = 'transaction';
    const resource = { ciphertext: encryptResource({ out_trade_no: outTradeNo, transaction_id: 'wx4200001', trade_state: 'SUCCESS' }, nonce, aad), nonce, associated_data: aad };
    const raw = JSON.stringify({ id: 'evt1', event_type: 'TRANSACTION.SUCCESS', resource });
    const ts = String(Math.floor(Date.now() / 1000));
    const cn = 'callbacknonce';
    const headers = { 'wechatpay-timestamp': ts, 'wechatpay-nonce': cn, 'wechatpay-signature': rsaSign(`${ts}\n${cn}\n${raw}\n`) };
    const r = await payments.handleWebhook('WECHAT_PAY', raw, headers['wechatpay-signature'], {}, headers);
    expect(r.ok).toBe(true);
    const tx = await prisma.paymentTransaction.findUnique({ where: { outTradeNo } });
    expect(tx!.status).toBe('PAID');
    expect(tx!.providerTradeNo).toBe('wx4200001');
    const sub = await prisma.tenantSubscription.findFirst({ where: { tenantId }, include: { plan: true } });
    expect(sub!.plan.code).toBe(planCode);
    const bad = raw.replace('evt1', 'evt2');
    await expect(payments.handleWebhook('WECHAT_PAY', bad, headers['wechatpay-signature'], {}, headers)).rejects.toBeInstanceOf(ForbiddenException);
  });
});

describe('支付宝 RSA2 签名与异步通知验签', () => {
  it('电脑网站支付：URL 参数签名可被公钥验证', async () => {
    const r = await payments.purchasePlan(tenantId, { planCode, provider: 'ALIPAY' });
    tradeNos.push(r.outTradeNo!);
    expect(r.payUrl).toContain('https://openapi.alipay.com/gateway.do?');
    const params = Object.fromEntries(new URL(r.payUrl).searchParams.entries());
    expect(params.method).toBe('alipay.trade.page.pay');
    const content = Object.keys(params).filter((k) => k !== 'sign' && k !== 'sign_type' && params[k] !== '').sort().map((k) => `${k}=${params[k]}`).join('&');
    expect(rsaVerify(content, params.sign)).toBe(true);
  });

  it('异步通知：RSA2 验签通过 → PAID；错误签名拒绝', async () => {
    const outTradeNo = tradeNos[1];
    const params: Record<string, string> = { out_trade_no: outTradeNo, trade_no: 'ali20260001', trade_status: 'TRADE_SUCCESS', total_amount: '10.00', app_id: '2021000000000001' };
    const content = Object.keys(params).sort().map((k) => `${k}=${params[k]}`).join('&');
    params.sign = rsaSign(content);
    params.sign_type = 'RSA2';
    const raw = Object.keys(params).map((k) => `${k}=${encodeURIComponent(params[k])}`).join('&');
    const r = await payments.handleWebhook('ALIPAY', raw, undefined, {});
    expect(r.ok).toBe(true);
    const tx = await prisma.paymentTransaction.findUnique({ where: { outTradeNo } });
    expect(tx!.status).toBe('PAID');
    const badParams = { ...params, sign: rsaSign(content + 'x') };
    const badRaw = Object.keys(badParams).map((k) => `${k}=${encodeURIComponent(badParams[k])}`).join('&');
    await expect(payments.handleWebhook('ALIPAY', badRaw, undefined, {})).rejects.toBeInstanceOf(ForbiddenException);
  });
});

describe('微信 JSAPI 与 PayPal 真实验签/退款', () => {
  it('JSAPI 下单：payer.openid 入参、prepay_id 返回、paySign 可被公钥验证', async () => {
    global.fetch = (async (url: string, init: RequestInit) => {
      captured = { url: String(url), init };
      return { ok: true, json: async () => ({ prepay_id: 'wx201410272009395522657a690389285100' }), text: async () => '' } as Response;
    }) as typeof fetch;
    const r = await payments.createCharge(tenantId, { provider: 'WECHAT_PAY', amount: 10, openid: 'oUpF8uMuAJO_M2pxb1Q9zNjWeS6o' });
    tradeNos.push(r.outTradeNo);
    expect(captured!.url).toBe('https://api.mch.weixin.qq.com/v3/pay/transactions/jsapi');
    expect(String(captured!.init.body)).toContain('"openid":"oUpF8uMuAJO_M2pxb1Q9zNjWeS6o"');
    const j = r.jsapi!;
    expect(j.package).toBe('prepay_id=wx201410272009395522657a690389285100');
    expect(rsaVerify(`${j.appId}\n${j.timeStamp}\n${j.nonceStr}\n${j.package}\n`, j.paySign)).toBe(true);
    global.fetch = realFetch;
  });

  it('PayPal 回调：官方 verify-webhook-signature 返回 SUCCESS 才入账', async () => {
    const outTradeNo = `SBPP${suffix}`;
    await prisma.paymentTransaction.create({
      data: { tenantId, provider: 'PAYPAL', outTradeNo, amount: 10, currency: 'USD', status: 'PENDING', purpose: 'topup', raw: { sandbox: false } },
    });
    tradeNos.push(outTradeNo);
    const raw = JSON.stringify({ id: 'WH-EVT', event_type: 'CHECKOUT.ORDER.APPROVED', resource: { id: 'PP-ORDER-1' } });
    const headers = {
      'paypal-transmission-id': 'tid-1', 'paypal-transmission-time': new Date().toISOString(),
      'paypal-cert-url': 'https://api.paypal.com/v1/notifications/certs/CERT-1', 'paypal-auth-scheme': 'SHA256withRSA',
      'paypal-transmission-sig': 'sig-1',
    };
    let verifyBody: Record<string, unknown> | null = null;
    global.fetch = (async (url: string, init: RequestInit) => {
      const u = String(url);
      if (u.endsWith('/v1/oauth2/token')) return { ok: true, json: async () => ({ access_token: 'tok' }) } as Response;
      if (u.endsWith('/v1/notifications/verify-webhook-signature')) {
        verifyBody = JSON.parse(String(init.body));
        return { ok: true, json: async () => ({ verification_status: 'SUCCESS' }) } as Response;
      }
      throw new Error(`unexpected ${u}`);
    }) as typeof fetch;
    const r = await payments.handleWebhook('PAYPAL', raw, headers['paypal-transmission-sig'], { outTradeNo, status: 'PAID', providerTradeNo: 'PP-ORDER-1' }, headers);
    expect(r.ok).toBe(true);
    expect(verifyBody!.webhook_id).toBe('WH-TEST');
    expect(verifyBody!.transmission_id).toBe('tid-1');
    const tx = await prisma.paymentTransaction.findUnique({ where: { outTradeNo } });
    expect(tx!.status).toBe('PAID');
    global.fetch = realFetch;
  });

  it('PayPal 退款：查单取 capture id 后调 captures refund', async () => {
    const outTradeNo = tradeNos[tradeNos.length - 1];
    const calls: string[] = [];
    global.fetch = (async (url: string, init: RequestInit) => {
      const u = String(url);
      calls.push(u);
      if (u.endsWith('/v1/oauth2/token')) return { ok: true, json: async () => ({ access_token: 'tok' }) } as Response;
      if (u.includes('/v2/checkout/orders/PP-ORDER-1')) {
        return { ok: true, json: async () => ({ purchase_units: [{ payments: { captures: [{ id: 'CAP-1' }] } }] }) } as Response;
      }
      if (u.endsWith('/v2/payments/captures/CAP-1/refund')) {
        expect(String(init.body)).toContain('"value":"10"');
        return { ok: true, json: async () => ({ id: 'RF-1', status: 'COMPLETED' }) } as Response;
      }
      throw new Error(`unexpected ${u}`);
    }) as typeof fetch;
    const r = await payments.refund(tenantId, outTradeNo);
    expect(r.status).toBe('REFUNDED');
    expect(calls.some((c) => c.endsWith('/v2/payments/captures/CAP-1/refund'))).toBe(true);
    global.fetch = realFetch;
  });
});
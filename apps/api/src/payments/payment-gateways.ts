// SupplyBridge (c) 2026 www.djkz.top | 开发者: 微信 XTZDDJ / QQ 248197309 / admin@djkz.top
import { createHmac } from 'node:crypto';

/** 支付网关抽象：国内微信/支付宝 + 海外 Stripe(信用卡)/PayPal/Payoneer。
 *  - live=已配置真实凭据；未配置时由服务层决定沙箱或失败关闭。
 *  - 微信/支付宝商户级证书签名与回调验签需商户证书联调（live 标记 requires_manual），不伪造成功。
 *  - Stripe 回调验签为官方 t=/v1= HMAC-SHA256 方案，可离线纯函数实现。
 *  - Payoneer 定位为收款/提现而非结账网关，createCharge 标记 unsupported（如实）。
 */
export interface ChargeInput {
  outTradeNo: string;
  amount: string;
  currency: string;
  description: string;
  returnUrl?: string;
}
export interface ChargeResult {
  payUrl: string;
  providerTradeNo?: string;
}
export interface PaymentGateway {
  readonly provider: string;
  readonly live: boolean;
  readonly chargeSupported: boolean;
  createCharge(input: ChargeInput): Promise<ChargeResult>;
  /** live 验签；返回 true=通过。requires_manual 时抛错由服务层归一。 */
  verifyWebhook(rawBody: string, signature: string | undefined): Promise<boolean>;
  refund(input: { outTradeNo: string; providerTradeNo?: string; amount: string; currency: string }): Promise<void>;
}

export class RequiresManualError extends Error {
  constructor(msg: string) { super(msg); this.name = 'RequiresManualError'; }
}
export class UnsupportedError extends Error {
  constructor(msg: string) { super(msg); this.name = 'UnsupportedError'; }
}

export class WechatPayGateway implements PaymentGateway {
  readonly provider = 'WECHAT_PAY';
  readonly chargeSupported = true;
  constructor(private readonly cfg: { mchId?: string; apiV3Key?: string; appId?: string } = {}) {}
  get live() { return Boolean(this.cfg.mchId && this.cfg.apiV3Key && this.cfg.appId); }
  async createCharge(): Promise<ChargeResult> { throw new RequiresManualError('微信支付 V3 Native/JSAPI 需商户证书与私钥签名联调'); }
  async verifyWebhook(): Promise<boolean> { throw new RequiresManualError('微信支付回调需平台证书验签联调'); }
  async refund(): Promise<void> { throw new RequiresManualError('微信退款需商户证书联调'); }
}

export class AlipayGateway implements PaymentGateway {
  readonly provider = 'ALIPAY';
  readonly chargeSupported = true;
  constructor(private readonly cfg: { appId?: string; privateKey?: string; alipayPublicKey?: string } = {}) {}
  get live() { return Boolean(this.cfg.appId && this.cfg.privateKey && this.cfg.alipayPublicKey); }
  async createCharge(): Promise<ChargeResult> { throw new RequiresManualError('支付宝 RSA2 签名与电脑/手机网站支付需联调'); }
  async verifyWebhook(): Promise<boolean> { throw new RequiresManualError('支付宝异步通知需 RSA2 验签联调'); }
  async refund(): Promise<void> { throw new RequiresManualError('支付宝退款需联调'); }
}

/** Stripe 官方 webhook 签名：header `t=<ts>,v1=<hmac>`，hmac=HMAC-SHA256(`${t}.${rawBody}`, whSecret)。 */
export function verifyStripeSignature(rawBody: string, signatureHeader: string | undefined, whSecret: string, toleranceSec = 300): boolean {
  if (!signatureHeader) return false;
  const parts = Object.fromEntries(signatureHeader.split(',').map((kv) => kv.split('=') as [string, string]));
  const t = parts['t'];
  const v1 = parts['v1'];
  if (!t || !v1) return false;
  if (Math.abs(Date.now() / 1000 - Number(t)) > toleranceSec) return false;
  const expect = createHmac('sha256', whSecret).update(`${t}.${rawBody}`).digest('hex');
  return expect === v1;
}

export class StripeGateway implements PaymentGateway {
  readonly provider = 'STRIPE';
  readonly chargeSupported = true;
  constructor(private readonly cfg: { secretKey?: string; webhookSecret?: string } = {}, private readonly fetchImpl: typeof fetch = fetch) {}
  get live() { return Boolean(this.cfg.secretKey); }
  async createCharge(input: ChargeInput): Promise<ChargeResult> {
    const body = new URLSearchParams({
      'mode': 'payment',
      'success_url': input.returnUrl ?? 'https://example.invalid/success',
      'line_items[0][price_data][currency]': input.currency.toLowerCase(),
      'line_items[0][price_data][product_data][name]': input.description,
      'line_items[0][price_data][unit_amount]': String(Math.round(Number(input.amount) * 100)),
      'line_items[0][quantity]': '1',
      'client_reference_id': input.outTradeNo,
    });
    const res = await this.fetchImpl('https://api.stripe.com/v1/checkout/sessions', {
      method: 'POST',
      headers: { Authorization: `Bearer ${this.cfg.secretKey}`, 'Content-Type': 'application/x-www-form-urlencoded' },
      body,
    });
    if (!res.ok) throw new Error(`Stripe HTTP ${res.status}`);
    const json = (await res.json()) as { id?: string; url?: string };
    if (!json.url) throw new Error('Stripe 未返回 checkout url');
    return { payUrl: json.url, providerTradeNo: json.id };
  }
  async verifyWebhook(rawBody: string, signature: string | undefined): Promise<boolean> {
    if (!this.cfg.webhookSecret) throw new RequiresManualError('Stripe 未配置 webhook secret');
    return verifyStripeSignature(rawBody, signature, this.cfg.webhookSecret);
  }
  async refund(input: { providerTradeNo?: string; amount: string; currency: string }): Promise<void> {
    if (!input.providerTradeNo) throw new RequiresManualError('Stripe 退款需 payment_intent');
    const body = new URLSearchParams({ payment_intent: input.providerTradeNo, amount: String(Math.round(Number(input.amount) * 100)) });
    const res = await this.fetchImpl('https://api.stripe.com/v1/refunds', {
      method: 'POST',
      headers: { Authorization: `Bearer ${this.cfg.secretKey}`, 'Content-Type': 'application/x-www-form-urlencoded' },
      body,
    });
    if (!res.ok) throw new Error(`Stripe refund HTTP ${res.status}`);
  }
}

export class PaypalGateway implements PaymentGateway {
  readonly provider = 'PAYPAL';
  readonly chargeSupported = true;
  constructor(private readonly cfg: { clientId?: string; clientSecret?: string; baseUrl?: string } = {}, private readonly fetchImpl: typeof fetch = fetch) {}
  get live() { return Boolean(this.cfg.clientId && this.cfg.clientSecret); }
  private base() { return this.cfg.baseUrl ?? 'https://api-m.paypal.com'; }
  private async token(): Promise<string> {
    const res = await this.fetchImpl(`${this.base()}/v1/oauth2/token`, {
      method: 'POST',
      headers: { Authorization: `Basic ${Buffer.from(`${this.cfg.clientId}:${this.cfg.clientSecret}`).toString('base64')}`, 'Content-Type': 'application/x-www-form-urlencoded' },
      body: 'grant_type=client_credentials',
    });
    if (!res.ok) throw new Error(`PayPal token HTTP ${res.status}`);
    return ((await res.json()) as { access_token: string }).access_token;
  }
  async createCharge(input: ChargeInput): Promise<ChargeResult> {
    const token = await this.token();
    const res = await this.fetchImpl(`${this.base()}/v2/checkout/orders`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        intent: 'CAPTURE',
        purchase_units: [{ reference_id: input.outTradeNo, amount: { currency_code: input.currency, value: input.amount } }],
        application_context: { return_url: input.returnUrl ?? 'https://example.invalid/return' },
      }),
    });
    if (!res.ok) throw new Error(`PayPal order HTTP ${res.status}`);
    const json = (await res.json()) as { id?: string; links?: Array<{ rel: string; href: string }> };
    const approve = json.links?.find((l) => l.rel === 'approve')?.href;
    if (!approve) throw new Error('PayPal 未返回 approve link');
    return { payUrl: approve, providerTradeNo: json.id };
  }
  async verifyWebhook(): Promise<boolean> { throw new RequiresManualError('PayPal 回调需 verify-webhook-signature 接口联调'); }
  async refund(): Promise<void> { throw new RequiresManualError('PayPal 退款需 captures refund 联调'); }
}

export class PayoneerGateway implements PaymentGateway {
  readonly provider = 'PAYONEER';
  readonly chargeSupported = false; // 收款/提现定位，非结账网关
  constructor(private readonly cfg: { programId?: string; apiToken?: string } = {}) {}
  get live() { return Boolean(this.cfg.programId && this.cfg.apiToken); }
  async createCharge(): Promise<ChargeResult> { throw new UnsupportedError('Payoneer 为收款/提现通道，不支持站内结账；请用作提现/收款对账'); }
  async verifyWebhook(): Promise<boolean> { throw new RequiresManualError('Payoneer 通知需联调'); }
  async refund(): Promise<void> { throw new UnsupportedError('Payoneer 不支持结账退款'); }
}

/** 沙箱验签：HMAC-SHA256(outTradeNo|status, sandboxSecret)。仅 PAYMENTS_SANDBOX=1 时启用。 */
export function sandboxSignature(outTradeNo: string, status: string, secret: string): string {
  return createHmac('sha256', secret).update(`${outTradeNo}|${status}`).digest('hex');
}
// SupplyBridge (c) 2026 www.djkz.top | 开发者: 微信 XTZDDJ / QQ 248197309 / admin@djkz.top
import { createDecipheriv, createHmac, createSign, createVerify, createPublicKey, randomBytes } from 'node:crypto';

/** 支付网关抽象：国内微信/支付宝 + 海外 Stripe(信用卡)/PayPal/Payoneer。
 *  - live=已配置真实凭据；未配置时由服务层决定沙箱或失败关闭。
 *  - 微信 V3：商户私钥 SHA256-RSA2048 请求签名 + 平台证书/公钥回调验签 + APIv3 AES-GCM 回调解密。
 *  - 支付宝：RSA2 请求签名 + 异步通知 RSA2 验签。
 *  - Stripe 回调验签为官方 t=/v1= HMAC-SHA256 方案，可离线纯函数实现。
 *  - Payoneer 定位为收款/提现而非结账网关，createCharge 标记 unsupported（如实）。
 */
export interface ChargeInput {
  outTradeNo: string;
  amount: string;
  currency: string;
  description: string;
  returnUrl?: string;
  /** 微信 JSAPI 付款人 openid（公众号/小程序内支付时传）；不传走 Native 扫码。 */
  openid?: string;
}
export interface ChargeResult {
  payUrl: string;
  providerTradeNo?: string;
  /** 微信 JSAPI 调起支付参数（前端 wx.requestPayment / WeixinJSBridge 用）。 */
  jsapi?: { appId: string; timeStamp: string; nonceStr: string; package: string; signType: 'RSA'; paySign: string };
}
export interface PaymentGateway {
  readonly provider: string;
  readonly live: boolean;
  readonly chargeSupported: boolean;
  createCharge(input: ChargeInput): Promise<ChargeResult>;
  /** live 验签；返回 true=通过。requires_manual 时抛错由服务层归一。headers 供微信/支付宝取回调头。 */
  verifyWebhook(rawBody: string, signature: string | undefined, headers?: Record<string, string | undefined>): Promise<boolean>;
  refund(input: { outTradeNo: string; providerTradeNo?: string; amount: string; currency: string }): Promise<void>;
}

export class RequiresManualError extends Error {
  constructor(msg: string) { super(msg); this.name = 'RequiresManualError'; }
}
export class UnsupportedError extends Error {
  constructor(msg: string) { super(msg); this.name = 'UnsupportedError'; }
}

/** 裸 base64 密钥补 PEM 头；已带 BEGIN 的原样返回（证书 PEM 也支持）。
 *  兼容环境变量单行写法：字面量 \n 统一还原为真实换行。 */
function toPem(key: string, type: 'PRIVATE' | 'PUBLIC'): string {
  const k = key.trim().replace(/\\n/g, '\n');
  if (k.includes('-----BEGIN')) return k;
  const body = k.replace(/\s+/g, '').match(/.{1,64}/g)?.join('\n') ?? k;
  return `-----BEGIN ${type} KEY-----\n${body}\n-----END ${type} KEY-----`;
}
function rsaSign(privatePem: string, message: string): string {
  return createSign('RSA-SHA256').update(message).sign(toPem(privatePem, 'PRIVATE'), 'base64');
}
function rsaVerify(publicPem: string, message: string, sig: string): boolean {
  try {
    return createVerify('RSA-SHA256').update(message).verify(createPublicKey(toPem(publicPem, 'PUBLIC')), sig, 'base64');
  } catch {
    return false;
  }
}
const cents = (amount: string) => String(Math.round(Number(amount) * 100));

export interface WechatCfg {
  mchId?: string; apiV3Key?: string; appId?: string;
  privateKeyPem?: string; serialNo?: string; platformCert?: string; notifyUrl?: string;
}

export class WechatPayGateway implements PaymentGateway {
  readonly provider = 'WECHAT_PAY';
  readonly chargeSupported = true;
  constructor(private readonly cfg: WechatCfg = {}, private readonly fetchImpl: typeof fetch = fetch) {}
  get live() { return Boolean(this.cfg.mchId && this.cfg.apiV3Key && this.cfg.appId && this.cfg.privateKeyPem && this.cfg.serialNo && this.cfg.platformCert && this.cfg.notifyUrl); }
  private authHeader(method: string, path: string, body: string): string {
    const ts = String(Math.floor(Date.now() / 1000));
    const nonce = randomBytes(16).toString('hex');
    const sig = rsaSign(this.cfg.privateKeyPem!, `${method}\n${path}\n${ts}\n${nonce}\n${body}\n`);
    return `WECHATPAY2-SHA256-RSA2048 mchid="${this.cfg.mchId}",nonce_str="${nonce}",signature="${sig}",timestamp="${ts}",serial_no="${this.cfg.serialNo}"`;
  }
  async createCharge(input: ChargeInput): Promise<ChargeResult> {
    if (!this.cfg.notifyUrl) throw new RequiresManualError('微信支付未配置回调地址 notifyUrl');
    const jsapi = Boolean(input.openid);
    const path = jsapi ? '/v3/pay/transactions/jsapi' : '/v3/pay/transactions/native';
    const body = JSON.stringify({
      appid: this.cfg.appId, mchid: this.cfg.mchId, description: input.description,
      out_trade_no: input.outTradeNo, notify_url: this.cfg.notifyUrl,
      amount: { total: Number(cents(input.amount)), currency: input.currency || 'CNY' },
      ...(jsapi ? { payer: { openid: input.openid } } : {}),
    });
    const res = await this.fetchImpl(`https://api.mch.weixin.qq.com${path}`, {
      method: 'POST',
      headers: { Authorization: this.authHeader('POST', path, body), 'Content-Type': 'application/json', Accept: 'application/json' },
      body,
    });
    if (!res.ok) throw new Error(`微信支付 HTTP ${res.status}：${(await res.text()).slice(0, 300)}`);
    const json = (await res.json()) as { code_url?: string; prepay_id?: string };
    if (jsapi) {
      if (!json.prepay_id) throw new Error('微信支付未返回 prepay_id');
      const timeStamp = String(Math.floor(Date.now() / 1000));
      const nonceStr = randomBytes(16).toString('hex');
      const pkg = `prepay_id=${json.prepay_id}`;
      const paySign = rsaSign(this.cfg.privateKeyPem!, `${this.cfg.appId}\n${timeStamp}\n${nonceStr}\n${pkg}\n`);
      return {
        payUrl: `jsapi://${pkg}`,
        providerTradeNo: json.prepay_id,
        jsapi: { appId: this.cfg.appId!, timeStamp, nonceStr, package: pkg, signType: 'RSA', paySign },
      };
    }
    if (!json.code_url) throw new Error('微信支付未返回 code_url');
    return { payUrl: json.code_url };
  }
  async verifyWebhook(rawBody: string, signature: string | undefined, headers: Record<string, string | undefined> = {}): Promise<boolean> {
    if (!this.cfg.platformCert) throw new RequiresManualError('微信支付未配置平台证书/公钥，无法回调验签');
    const ts = headers['wechatpay-timestamp'];
    const nonce = headers['wechatpay-nonce'];
    if (!ts || !nonce || !signature) return false;
    if (Math.abs(Date.now() / 1000 - Number(ts)) > 300) return false;
    return rsaVerify(this.cfg.platformCert, `${ts}\n${nonce}\n${rawBody}\n`, signature);
  }
  /** 解密回调 resource（APIv3 AES-256-GCM），映射为内部支付单字段。 */
  parseCallback(rawBody: string): { outTradeNo?: string; status?: string; providerTradeNo?: string } {
    const res = (JSON.parse(rawBody) as { resource?: { ciphertext: string; nonce: string; associated_data?: string } }).resource;
    if (!res) throw new Error('微信回调缺少 resource');
    const data = Buffer.from(res.ciphertext, 'base64');
    const d = createDecipheriv('aes-256-gcm', Buffer.from(this.cfg.apiV3Key!, 'utf8'), Buffer.from(res.nonce, 'utf8'));
    d.setAuthTag(data.subarray(data.length - 16));
    if (res.associated_data) d.setAAD(Buffer.from(res.associated_data, 'utf8'));
    const plain = JSON.parse(Buffer.concat([d.update(data.subarray(0, data.length - 16)), d.final()]).toString('utf8')) as {
      out_trade_no?: string; transaction_id?: string; trade_state?: string;
    };
    return {
      outTradeNo: plain.out_trade_no,
      providerTradeNo: plain.transaction_id,
      status: plain.trade_state === 'SUCCESS' ? 'PAID' : plain.trade_state === 'REFUND' ? 'REFUNDED' : 'FAILED',
    };
  }
  async refund(input: { outTradeNo: string; amount: string; currency: string }): Promise<void> {
    const path = '/v3/refund/domestic/refunds';
    const body = JSON.stringify({
      out_trade_no: input.outTradeNo, out_refund_no: `RF${input.outTradeNo}`,
      amount: { refund: Number(cents(input.amount)), total: Number(cents(input.amount)), currency: input.currency || 'CNY' },
    });
    const res = await this.fetchImpl(`https://api.mch.weixin.qq.com${path}`, {
      method: 'POST',
      headers: { Authorization: this.authHeader('POST', path, body), 'Content-Type': 'application/json', Accept: 'application/json' },
      body,
    });
    if (!res.ok) throw new Error(`微信退款 HTTP ${res.status}：${(await res.text()).slice(0, 300)}`);
  }
}

export interface AlipayCfg { appId?: string; privateKey?: string; alipayPublicKey?: string; notifyUrl?: string; }

export class AlipayGateway implements PaymentGateway {
  readonly provider = 'ALIPAY';
  readonly chargeSupported = true;
  constructor(private readonly cfg: AlipayCfg = {}, private readonly fetchImpl: typeof fetch = fetch) {}
  get live() { return Boolean(this.cfg.appId && this.cfg.privateKey && this.cfg.alipayPublicKey && this.cfg.notifyUrl); }
  /** 签名内容：剔除 sign/sign_type 与空值后按 key 升序拼接（值不做 urlencode）。 */
  private signContent(params: Record<string, string>): string {
    return Object.keys(params).filter((k) => k !== 'sign' && k !== 'sign_type' && params[k] !== '')
      .sort().map((k) => `${k}=${params[k]}`).join('&');
  }
  private sign(params: Record<string, string>): string {
    return rsaSign(this.cfg.privateKey!, this.signContent(params));
  }
  async createCharge(input: ChargeInput): Promise<ChargeResult> {
    if (!this.cfg.notifyUrl) throw new RequiresManualError('支付宝未配置回调地址 notifyUrl');
    const now = new Date(Date.now() + 8 * 3600 * 1000).toISOString().replace('T', ' ').slice(0, 19);
    const params: Record<string, string> = {
      app_id: this.cfg.appId!, method: 'alipay.trade.page.pay', format: 'JSON', charset: 'utf-8',
      sign_type: 'RSA2', timestamp: now, version: '1.0', notify_url: this.cfg.notifyUrl,
      return_url: input.returnUrl ?? this.cfg.notifyUrl,
      biz_content: JSON.stringify({ out_trade_no: input.outTradeNo, total_amount: input.amount, subject: input.description, product_code: 'FAST_INSTANT_TRADE_PAY' }),
    };
    params.sign = this.sign(params);
    const query = Object.keys(params).sort().map((k) => `${k}=${encodeURIComponent(params[k])}`).join('&');
    return { payUrl: `https://openapi.alipay.com/gateway.do?${query}` };
  }
  async verifyWebhook(rawBody: string, signature: string | undefined): Promise<boolean> {
    if (!this.cfg.alipayPublicKey || !signature) return false;
    const p = Object.fromEntries(new URLSearchParams(rawBody).entries());
    return rsaVerify(this.cfg.alipayPublicKey, this.signContent(p), signature);
  }
  async refund(input: { outTradeNo: string; amount: string }): Promise<void> {
    const now = new Date(Date.now() + 8 * 3600 * 1000).toISOString().replace('T', ' ').slice(0, 19);
    const params: Record<string, string> = {
      app_id: this.cfg.appId!, method: 'alipay.trade.refund', format: 'JSON', charset: 'utf-8',
      sign_type: 'RSA2', timestamp: now, version: '1.0',
      biz_content: JSON.stringify({ out_trade_no: input.outTradeNo, refund_amount: input.amount }),
    };
    params.sign = this.sign(params);
    const res = await this.fetchImpl('https://openapi.alipay.com/gateway.do', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: Object.keys(params).sort().map((k) => `${k}=${encodeURIComponent(params[k])}`).join('&'),
    });
    if (!res.ok) throw new Error(`支付宝退款 HTTP ${res.status}`);
    const json = (await res.json()) as { alipay_trade_refund_response?: { code?: string; sub_msg?: string } };
    if (json.alipay_trade_refund_response?.code !== '10000') throw new Error(`支付宝退款拒绝：${json.alipay_trade_refund_response?.sub_msg ?? '未知'}`);
  }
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
  constructor(private readonly cfg: { clientId?: string; clientSecret?: string; baseUrl?: string; webhookId?: string } = {}, private readonly fetchImpl: typeof fetch = fetch) {}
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
  /** 官方 verify-webhook-signature 接口验签（需配置 Webhook ID + 回调传输头）。 */
  async verifyWebhook(rawBody: string, signature: string | undefined, headers: Record<string, string | undefined> = {}): Promise<boolean> {
    if (!this.cfg.webhookId) throw new RequiresManualError('PayPal 未配置 Webhook ID');
    const transmissionId = headers['paypal-transmission-id'];
    const transmissionTime = headers['paypal-transmission-time'];
    const certUrl = headers['paypal-cert-url'];
    const authScheme = headers['paypal-auth-scheme'];
    if (!transmissionId || !transmissionTime || !certUrl || !signature) return false;
    const token = await this.token();
    const res = await this.fetchImpl(`${this.base()}/v1/notifications/verify-webhook-signature`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        transmission_id: transmissionId,
        transmission_time: transmissionTime,
        cert_url: certUrl,
        auth_scheme: authScheme ?? 'SHA256withRSA',
        transmission_sig: signature,
        webhook_id: this.cfg.webhookId,
        webhook_event: JSON.parse(rawBody),
      }),
    });
    if (!res.ok) throw new Error(`PayPal 验签接口 HTTP ${res.status}`);
    const json = (await res.json()) as { verification_status?: string };
    return json.verification_status === 'SUCCESS';
  }
  /** 退款：订单 → capture id → captures refund（官方两步）。 */
  async refund(input: { outTradeNo: string; providerTradeNo?: string; amount: string; currency: string }): Promise<void> {
    if (!input.providerTradeNo) throw new RequiresManualError('PayPal 退款缺订单号（providerTradeNo）');
    const token = await this.token();
    const orderRes = await this.fetchImpl(`${this.base()}/v2/checkout/orders/${input.providerTradeNo}`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    if (!orderRes.ok) throw new Error(`PayPal 查单 HTTP ${orderRes.status}`);
    const order = (await orderRes.json()) as { purchase_units?: Array<{ payments?: { captures?: Array<{ id: string }> } }> };
    const captureId = order.purchase_units?.[0]?.payments?.captures?.[0]?.id;
    if (!captureId) throw new Error('PayPal 订单尚未 capture，无法退款');
    const res = await this.fetchImpl(`${this.base()}/v2/payments/captures/${captureId}/refund`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ amount: { value: input.amount, currency_code: input.currency } }),
    });
    if (!res.ok) throw new Error(`PayPal 退款 HTTP ${res.status}：${(await res.text()).slice(0, 300)}`);
  }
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
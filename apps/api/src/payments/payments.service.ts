// SupplyBridge (c) 2026 www.djkz.top | 开发者: 微信 XTZDDJ / QQ 248197309 / admin@djkz.top
import { BadRequestException, ForbiddenException, Injectable } from '@nestjs/common';
import { randomBytes } from 'node:crypto';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { BillingService } from '../billing/billing.service';
import { decryptCredential, encryptCredential } from '../common/credential-crypto';
import {
  AlipayGateway,
  PaypalGateway,
  PayoneerGateway,
  RequiresManualError,
  StripeGateway,
  UnsupportedError,
  WechatPayGateway,
  sandboxSignature,
  type PaymentGateway,
} from './payment-gateways';

export interface CreateChargeDto {
  provider: string;
  amount: string | number;
  currency?: string;
  purpose?: string;
  description?: string;
  returnUrl?: string;
  openid?: string;
}

export interface PurchasePlanDto {
  planCode: string;
  provider: string;
  returnUrl?: string;
}

const PROVIDERS = ['WECHAT_PAY', 'ALIPAY', 'STRIPE', 'PAYPAL', 'PAYONEER'] as const;
type ProviderCode = (typeof PROVIDERS)[number];

const PROVIDER_LABELS: Record<ProviderCode, string> = {
  WECHAT_PAY: '微信支付',
  ALIPAY: '支付宝',
  STRIPE: 'Stripe（信用卡）',
  PAYPAL: 'PayPal（贝宝）',
  PAYONEER: 'Payoneer（派安盈，收款/提现）',
};

/** 各渠道在后台可填写的凭据字段（加密入库；超管配置页回显已保存值）。
 *  约定：label 保持简短不换行，补充说明放 hint（输入框下方提示）；
 *  autoPath=按当前访问域名拼路径自动填入（如回调地址）；autoValue=固定默认值自动填入（如接口地址）。 */
export interface PaymentConfigField { key: string; label: string; hint?: string; autoPath?: string; autoValue?: string }
const CONFIG_FIELDS: Record<ProviderCode, PaymentConfigField[]> = {
  WECHAT_PAY: [
    { key: 'mchId', label: '商户号', hint: '微信支付商户号 mchId，pay.weixin.qq.com 商户平台查看' },
    { key: 'apiV3Key', label: 'APIv3 密钥', hint: '32 位 APIv3 密钥，商户平台「API 安全」中设置' },
    { key: 'appId', label: 'AppID', hint: '公众号 / 小程序 / 移动应用的 AppID' },
    { key: 'privateKeyPem', label: '商户私钥', hint: 'apiclient_key.pem 的完整 PEM 内容，支持多行粘贴' },
    { key: 'serialNo', label: '证书序列号', hint: '商户 API 证书序列号，商户平台「API 证书」查看' },
    { key: 'platformCert', label: '平台证书', hint: '微信支付平台证书/公钥的完整 PEM 内容（回调验签用）' },
    { key: 'notifyUrl', label: '回调地址', hint: '格式：https://你的域名/api/v1/payments/webhook/WECHAT_PAY，已按当前访问域名自动填写；必须是公网 HTTPS 地址，可修改。', autoPath: '/api/v1/payments/webhook/WECHAT_PAY' },
  ],
  ALIPAY: [
    { key: 'appId', label: '应用 AppID', hint: '支付宝开放平台创建应用后获得' },
    { key: 'privateKey', label: '应用私钥', hint: '开放平台「应用私钥」，单行粘贴' },
    { key: 'alipayPublicKey', label: '支付宝公钥', hint: '开放平台「支付宝公钥」（不是应用公钥）' },
    { key: 'notifyUrl', label: '回调地址', hint: '格式：https://你的域名/api/v1/payments/webhook/ALIPAY，已按当前访问域名自动填写；必须是公网 HTTPS 地址，可修改。', autoPath: '/api/v1/payments/webhook/ALIPAY' },
  ],
  STRIPE: [
    { key: 'secretKey', label: 'Secret Key', hint: 'sk_ 开头，dashboard.stripe.com → Developers → API keys 获取' },
    { key: 'webhookSecret', label: 'Webhook Secret', hint: 'whsec_ 开头，Webhook 端点的签名密钥；回调地址 https://你的域名/api/v1/payments/webhook/STRIPE' },
  ],
  PAYPAL: [
    { key: 'clientId', label: 'Client ID', hint: 'developer.paypal.com 创建应用获得' },
    { key: 'clientSecret', label: 'Client Secret', hint: '与 Client ID 配套的应用密钥' },
    { key: 'webhookId', label: 'Webhook ID', hint: '回调验签用；回调地址 https://你的域名/api/v1/payments/webhook/PAYPAL' },
    { key: 'baseUrl', label: '接口地址', hint: '已按默认填入正式地址 https://api-m.paypal.com；沙箱/测试改填 https://api-m.sandbox.paypal.com', autoValue: 'https://api-m.paypal.com' },
  ],
  PAYONEER: [
    { key: 'programId', label: 'Program ID', hint: 'Payoneer 合作伙伴计划 ID' },
    { key: 'apiToken', label: 'API Token', hint: 'Payoneer 后台生成的访问令牌' },
  ],
};

@Injectable()
export class PaymentsService {
  constructor(private readonly prisma: PrismaService, private readonly billing: BillingService) {}

  /** 沙箱开关：后台设置优先，未设置时跟随环境变量。 */
  private async sandboxOn(): Promise<boolean> {
    const setting = await this.prisma.platformSetting.findFirst();
    if (setting?.paymentsSandbox !== null && setting?.paymentsSandbox !== undefined) return setting.paymentsSandbox;
    return process.env.PAYMENTS_SANDBOX === '1';
  }

  private sandboxSecret(): string {
    return process.env.PAYMENTS_SANDBOX_SECRET || 'sb-sandbox';
  }

  /** 凭据解析：后台加密入库配置优先，缺省回退环境变量（兼容既有部署）。 */
  private async gateway(provider: ProviderCode): Promise<{ gw: PaymentGateway; enabled: boolean; fromDb: boolean }> {
    const row = await this.prisma.paymentGatewayConfig.findUnique({ where: { provider } });
    const enabled = row ? row.enabled : true;
    let cfg: Record<string, string> = {};
    let fromDb = false;
    if (row?.configEnc) {
      try {
        cfg = JSON.parse(decryptCredential(row.configEnc)) as Record<string, string>;
        fromDb = true;
      } catch {
        cfg = {};
      }
    }
    const env = process.env;
    const gw = ((): PaymentGateway => {
      switch (provider) {
        case 'WECHAT_PAY':
          return new WechatPayGateway({
            mchId: cfg.mchId || env.WECHAT_PAY_MCH_ID,
            apiV3Key: cfg.apiV3Key || env.WECHAT_PAY_API_V3_KEY,
            appId: cfg.appId || env.WECHAT_PAY_APP_ID,
            privateKeyPem: cfg.privateKeyPem || env.WECHAT_PAY_PRIVATE_KEY_PEM,
            serialNo: cfg.serialNo || env.WECHAT_PAY_SERIAL_NO,
            platformCert: cfg.platformCert || env.WECHAT_PAY_PLATFORM_CERT,
            notifyUrl: cfg.notifyUrl || env.WECHAT_PAY_NOTIFY_URL,
          });
        case 'ALIPAY':
          return new AlipayGateway({
            appId: cfg.appId || env.ALIPAY_APP_ID,
            privateKey: cfg.privateKey || env.ALIPAY_PRIVATE_KEY,
            alipayPublicKey: cfg.alipayPublicKey || env.ALIPAY_PUBLIC_KEY,
            notifyUrl: cfg.notifyUrl || env.ALIPAY_NOTIFY_URL,
          });
        case 'STRIPE':
          return new StripeGateway({
            secretKey: cfg.secretKey || env.STRIPE_SECRET_KEY,
            webhookSecret: cfg.webhookSecret || env.STRIPE_WEBHOOK_SECRET,
          });
        case 'PAYPAL':
          return new PaypalGateway({
            clientId: cfg.clientId || env.PAYPAL_CLIENT_ID,
            clientSecret: cfg.clientSecret || env.PAYPAL_CLIENT_SECRET,
            baseUrl: cfg.baseUrl || env.PAYPAL_BASE_URL,
            webhookId: cfg.webhookId || env.PAYPAL_WEBHOOK_ID,
          });
        case 'PAYONEER':
          return new PayoneerGateway({
            programId: cfg.programId || env.PAYONEER_PROGRAM_ID,
            apiToken: cfg.apiToken || env.PAYONEER_API_TOKEN,
          });
      }
    })();
    return { gw, enabled, fromDb };
  }

  private assertProvider(provider: string): ProviderCode {
    if (!(PROVIDERS as readonly string[]).includes(provider)) throw new BadRequestException('未知支付渠道');
    return provider as ProviderCode;
  }

  async providers() {
    const sandbox = await this.sandboxOn();
    const list = [];
    for (const p of PROVIDERS) {
      const { gw, enabled } = await this.gateway(p);
      if (!enabled) continue;
      list.push({
        provider: p,
        label: PROVIDER_LABELS[p],
        region: p === 'WECHAT_PAY' || p === 'ALIPAY' ? 'CN' : 'GLOBAL',
        live: gw.live,
        chargeSupported: gw.chargeSupported,
        sandbox: sandbox && !gw.live,
        sandboxAvailable: sandbox && !gw.live,
      });
    }
    return { sandbox, providers: list };
  }

  private outTradeNo(): string {
    return `SB${Date.now()}${randomBytes(3).toString('hex')}`;
  }

  async createCharge(
    tenantId: string,
    dto: CreateChargeDto,
    subscription?: { planCode: string; serviceDays: number },
  ) {
    const provider = this.assertProvider(dto.provider);
    const { gw, enabled } = await this.gateway(provider);
    if (!enabled) throw new BadRequestException('该支付渠道已被平台停用');
    const amount = Number(dto.amount);
    if (!Number.isFinite(amount) || amount <= 0) throw new BadRequestException('金额无效');
    const currency = (dto.currency || 'CNY').toUpperCase();
    const outTradeNo = this.outTradeNo();
    const sandbox = await this.sandboxOn();
    const useSandbox = sandbox && !gw.live;

    if (!gw.chargeSupported) {
      throw new BadRequestException('Payoneer 为收款/提现通道，不支持站内结账；请用作提现/收款对账');
    }

    const tx = await this.prisma.paymentTransaction.create({
      data: {
        tenantId,
        provider: provider as never,
        outTradeNo,
        amount: new Prisma.Decimal(amount),
        currency,
        status: 'CREATED',
        purpose: subscription ? 'subscription' : dto.purpose || 'topup',
        planCode: subscription?.planCode,
        serviceDays: subscription?.serviceDays,
        raw: { sandbox: useSandbox, description: dto.description ?? null } as Prisma.InputJsonValue,
      },
    });

    if (useSandbox) {
      await this.prisma.paymentTransaction.update({ where: { id: tx.id }, data: { status: 'PENDING' } });
      return {
        outTradeNo,
        status: 'PENDING',
        sandbox: true,
        provider,
        payUrl: `sandbox://pay/${outTradeNo}`,
        message: '沙箱模式：未配置真实商户凭据，可在页面点“模拟支付成功”完成演示；上线请在平台设置→支付网关填写真实凭据。',
      };
    }

    if (!gw.live) {
      // 失败关闭：未配真实凭据且沙箱未开启，绝不伪造成功
      await this.prisma.paymentTransaction.update({ where: { id: tx.id }, data: { status: 'FAILED' } });
      throw new ForbiddenException('该渠道未配置真实凭据且沙箱未开启，已拒绝收款（失败关闭）');
    }

    try {
      const charge = await gw.createCharge({ outTradeNo, amount: String(amount), currency, description: dto.description || 'SupplyBridge', returnUrl: dto.returnUrl, openid: dto.openid });
      await this.prisma.paymentTransaction.update({ where: { id: tx.id }, data: { providerTradeNo: charge.providerTradeNo, status: 'PENDING', payUrl: charge.payUrl } });
      return { outTradeNo, status: 'PENDING', sandbox: false, provider, payUrl: charge.payUrl, jsapi: charge.jsapi };
    } catch (e) {
      await this.prisma.paymentTransaction.update({ where: { id: tx.id }, data: { status: 'FAILED' } });
      if (e instanceof RequiresManualError) throw new BadRequestException(`渠道配置不完整：${e.message}（补齐保存后即真实收款；未补齐可开沙箱演示）`);
      if (e instanceof UnsupportedError) throw new BadRequestException(e.message);
      throw new BadRequestException(`发起支付失败：${(e as Error).message}`);
    }
  }

  /** 租户自助购买/续费套餐：0 元套餐直接开通；付费套餐发起支付，回调成功后自动开通。 */
  async purchasePlan(tenantId: string, dto: PurchasePlanDto) {
    const plan = await this.prisma.subscriptionPlan.findUnique({ where: { code: dto.planCode } });
    if (!plan || !plan.isActive) throw new BadRequestException('套餐不存在或已下架');
    const price = Number(plan.priceMonthly);
    if (price <= 0) {
      await this.billing.assignPlan(tenantId, plan.code, 30, 'ACTIVE');
      return { outTradeNo: null, status: 'PAID', free: true, message: `已开通「${plan.name}」` };
    }
    const charge = await this.createCharge(
      tenantId,
      { provider: dto.provider, amount: price, currency: plan.currency, description: `订阅「${plan.name}」30天`, returnUrl: dto.returnUrl },
      { planCode: plan.code, serviceDays: 30 },
    );
    return { ...charge, free: false };
  }

  /** 沙箱演示确认：仅沙箱开启且该笔为沙箱单时可用，等价于收到渠道成功回调。 */
  async sandboxConfirm(tenantId: string, outTradeNo: string) {
    if (!(await this.sandboxOn())) throw new BadRequestException('沙箱未开启');
    const tx = await this.prisma.paymentTransaction.findUnique({ where: { outTradeNo } });
    if (!tx || tx.tenantId !== tenantId) throw new BadRequestException('支付单不存在');
    const meta = (tx.raw ?? {}) as { sandbox?: boolean };
    if (meta.sandbox === false) throw new BadRequestException('真实支付单不能模拟确认');
    if (tx.status === 'PAID') return { ok: true, status: 'PAID' };
    const body = { outTradeNo, status: 'PAID' };
    const raw = JSON.stringify(body);
    const sig = sandboxSignature(outTradeNo, 'PAID', this.sandboxSecret());
    return this.handleWebhook(tx.provider, raw, sig, body);
  }

  async handleWebhook(providerRaw: string, rawBody: string, signature: string | undefined, parsed: { outTradeNo?: string; status?: string; providerTradeNo?: string }, headers: Record<string, string | undefined> = {}) {
    const provider = this.assertProvider(providerRaw);
    const { gw } = await this.gateway(provider);
    const sandbox = await this.sandboxOn();
    let body = parsed;
    let sig = signature;
    if (provider === 'ALIPAY' && (!sandbox || gw.live)) {
      const p = new URLSearchParams(rawBody);
      body = { outTradeNo: p.get('out_trade_no') ?? undefined, status: p.get('trade_status') ?? undefined, providerTradeNo: p.get('trade_no') ?? undefined };
      sig = p.get('sign') ?? undefined;
    }
    let ok = false;
    if (sandbox && !gw.live) {
      const expect = sandboxSignature(parsed.outTradeNo ?? '', parsed.status ?? '', this.sandboxSecret());
      ok = signature === expect;
    } else {
      try {
        ok = await gw.verifyWebhook(rawBody, sig, headers);
      } catch (e) {
        if (e instanceof RequiresManualError) throw new BadRequestException(`回调验签配置不完整：${e.message}`);
        throw e;
      }
    }
    if (!ok) throw new ForbiddenException('回调验签失败');
    // 沙箱桩回调是平台自带信封（无微信 resource），仅真实链路才解析 APIv3 密文
    if (provider === 'WECHAT_PAY' && gw instanceof WechatPayGateway && (gw.live || !sandbox)) body = gw.parseCallback(rawBody);

    const tx = await this.prisma.paymentTransaction.findUnique({ where: { outTradeNo: body.outTradeNo } });
    if (!tx) throw new BadRequestException('支付单不存在');
    if (tx.status === 'PAID') return { ok: true, idempotent: true };
    const statusUpper = (body.status ?? '').toUpperCase();
    // 支付宝通知用 TRADE_SUCCESS/TRADE_FINISHED 表示已付款
    const paidLike = statusUpper === 'PAID' || statusUpper === 'TRADE_SUCCESS' || statusUpper === 'TRADE_FINISHED';
    const next = paidLike ? 'PAID' : statusUpper === 'REFUNDED' ? 'REFUNDED' : 'FAILED';
    await this.prisma.paymentTransaction.update({
      where: { id: tx.id },
      data: {
        status: next,
        providerTradeNo: body.providerTradeNo ?? tx.providerTradeNo,
        raw: { ...((tx.raw ?? {}) as Record<string, unknown>), callback: rawBody.slice(0, 4000) } as Prisma.InputJsonValue,
        paidAt: next === 'PAID' ? new Date() : tx.paidAt,
      },
    });
    if (next === 'PAID') {
      // 订阅购买 → 按套餐开通；普通续费/充值 → 顺延天数
      if (tx.planCode) await this.billing.assignPlan(tx.tenantId, tx.planCode, tx.serviceDays ?? 30, 'ACTIVE');
      else await this.billing.renew(tx.tenantId, tx.serviceDays ?? 30);
    }
    return { ok: true, status: next };
  }

  async refund(tenantId: string, outTradeNo: string, amount?: string | number) {
    const tx = await this.prisma.paymentTransaction.findUnique({ where: { outTradeNo } });
    if (!tx || tx.tenantId !== tenantId) throw new BadRequestException('支付单不存在');
    if (tx.status !== 'PAID') throw new BadRequestException('仅已支付单可退款');
    const { gw } = await this.gateway(tx.provider);
    const sandbox = await this.sandboxOn();
    if (sandbox && !gw.live) {
      await this.prisma.paymentTransaction.update({ where: { id: tx.id }, data: { status: 'REFUNDED' } });
      return { ok: true, sandbox: true, status: 'REFUNDED' };
    }
    try {
      await gw.refund({ outTradeNo, providerTradeNo: tx.providerTradeNo ?? undefined, amount: String(amount ?? tx.amount), currency: tx.currency });
      await this.prisma.paymentTransaction.update({ where: { id: tx.id }, data: { status: 'REFUNDED' } });
      return { ok: true, sandbox: false, status: 'REFUNDED' };
    } catch (e) {
      if (e instanceof RequiresManualError) throw new BadRequestException(`退款需补齐渠道配置：${e.message}`);
      if (e instanceof UnsupportedError) throw new BadRequestException(e.message);
      throw new BadRequestException(`退款失败：${(e as Error).message}`);
    }
  }

  async list(tenantId: string) {
    const rows = await this.prisma.paymentTransaction.findMany({ where: { tenantId }, orderBy: { createdAt: 'desc' }, take: 100 });
    return rows.map((r) => ({
      id: r.id,
      provider: r.provider,
      outTradeNo: r.outTradeNo,
      amount: Number(r.amount),
      currency: r.currency,
      status: r.status,
      purpose: r.purpose,
      planCode: r.planCode,
      isLive: ((r.raw ?? {}) as { sandbox?: boolean }).sandbox === false,
      payUrl: r.payUrl,
      paidAt: r.paidAt,
      createdAt: r.createdAt,
    }));
  }

  // ── 平台超管：支付网关配置 ─────────────────────────────
  async adminConfig() {
    const sandbox = await this.sandboxOn();
    const list = [];
    for (const p of PROVIDERS) {
      const { gw, enabled, fromDb } = await this.gateway(p);
      const row = await this.prisma.paymentGatewayConfig.findUnique({ where: { provider: p } });
      let saved: Record<string, string> = {};
      if (row?.configEnc) {
        try { saved = JSON.parse(decryptCredential(row.configEnc)) as Record<string, string>; } catch { saved = {}; }
      }
      list.push({
        provider: p,
        label: PROVIDER_LABELS[p],
        enabled,
        live: gw.live,
        chargeSupported: gw.chargeSupported,
        fromDb,
        fields: CONFIG_FIELDS[p],
        config: saved,
      });
    }
    return { sandbox, providers: list };
  }

  async setAdminConfig(providerRaw: string, input: { enabled?: boolean; config?: Record<string, string> }) {
    const provider = this.assertProvider(providerRaw);
    const existing = await this.prisma.paymentGatewayConfig.findUnique({ where: { provider } });
    let configEnc = existing?.configEnc ?? null;
    if (input.config && Object.keys(input.config).length) {
      // 与已有配置合并（留空字段不覆盖），加密入库
      let prev: Record<string, string> = {};
      if (configEnc) {
        try { prev = JSON.parse(decryptCredential(configEnc)) as Record<string, string>; } catch { prev = {}; }
      }
      const merged: Record<string, string> = { ...prev };
      for (const [k, v] of Object.entries(input.config)) {
        if (typeof v === 'string' && v.trim()) merged[k] = v.trim();
      }
      configEnc = encryptCredential(JSON.stringify(merged));
    }
    const row = await this.prisma.paymentGatewayConfig.upsert({
      where: { provider },
      update: { enabled: input.enabled ?? existing?.enabled ?? true, configEnc },
      create: { provider, enabled: input.enabled ?? true, configEnc },
    });
    return { provider, enabled: row.enabled, saved: true };
  }

  async setSandbox(enabled: boolean | null) {
    const existing = await this.prisma.platformSetting.findFirst();
    if (existing) {
      await this.prisma.platformSetting.update({ where: { id: existing.id }, data: { paymentsSandbox: enabled } });
    } else {
      await this.prisma.platformSetting.create({ data: { paymentsSandbox: enabled } });
    }
    return { sandbox: await this.sandboxOn() };
  }
}
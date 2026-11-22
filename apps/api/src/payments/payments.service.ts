// SupplyBridge (c) 2026 www.djkz.top | 开发者: 微信 XTZDDJ / QQ 248197309 / admin@djkz.top
import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { randomBytes } from 'node:crypto';
import { PrismaService } from '../prisma/prisma.service';
import { BillingService } from '../billing/billing.service';
import {
  AlipayGateway, PayoneerGateway, PaypalGateway, RequiresManualError, StripeGateway, UnsupportedError, WechatPayGateway,
  sandboxSignature, type PaymentGateway,
} from './payment-gateways';

const D = (v: string | number) => new Prisma.Decimal(v);

export interface CreateChargeDto {
  provider: 'WECHAT_PAY' | 'ALIPAY' | 'STRIPE' | 'PAYPAL' | 'PAYONEER';
  purpose: 'subscription' | 'order' | 'deposit';
  amount: string | number;
  currency?: string;
  returnUrl?: string;
}

/** 支付编排：凭据门控 + 沙箱 + 回调验签 + 订阅续费联动。不碰货款托管，仅收平台服务费/站长自选收款。 */
@Injectable()
export class PaymentsService {
  private readonly gateways: Record<string, PaymentGateway>;
  private readonly sandbox = process.env.PAYMENTS_SANDBOX === '1';
  private readonly sandboxSecret = process.env.PAYMENTS_SANDBOX_SECRET ?? 'sb-sandbox';

  constructor(
    private readonly prisma: PrismaService,
    private readonly billing: BillingService,
  ) {
    this.gateways = {
      WECHAT_PAY: new WechatPayGateway({ mchId: process.env.WECHAT_PAY_MCH_ID, apiV3Key: process.env.WECHAT_PAY_API_V3_KEY, appId: process.env.WECHAT_PAY_APP_ID }),
      ALIPAY: new AlipayGateway({ appId: process.env.ALIPAY_APP_ID, privateKey: process.env.ALIPAY_PRIVATE_KEY, alipayPublicKey: process.env.ALIPAY_PUBLIC_KEY }),
      STRIPE: new StripeGateway({ secretKey: process.env.STRIPE_SECRET_KEY, webhookSecret: process.env.STRIPE_WEBHOOK_SECRET }),
      PAYPAL: new PaypalGateway({ clientId: process.env.PAYPAL_CLIENT_ID, clientSecret: process.env.PAYPAL_CLIENT_SECRET, baseUrl: process.env.PAYPAL_BASE_URL }),
      PAYONEER: new PayoneerGateway({ programId: process.env.PAYONEER_PROGRAM_ID, apiToken: process.env.PAYONEER_API_TOKEN }),
    };
  }

  providers() {
    return Object.values(this.gateways).map((g) => ({
      provider: g.provider,
      live: g.live,
      chargeSupported: g.chargeSupported,
      sandboxAvailable: this.sandbox && g.chargeSupported,
      region: g.provider === 'WECHAT_PAY' || g.provider === 'ALIPAY' ? 'CN' : 'GLOBAL',
    }));
  }

  async createCharge(tenantId: string, dto: CreateChargeDto) {
    const g = this.gateways[dto.provider];
    if (!g) throw new BadRequestException('未知支付渠道');
    if (!g.chargeSupported) throw new BadRequestException('该渠道不支持站内结账（Payoneer 为收款/提现通道）');
    const amount = Number(dto.amount);
    if (!Number.isFinite(amount) || amount <= 0) throw new BadRequestException('金额不合法');
    const outTradeNo = `SB${Date.now()}${randomBytes(3).toString('hex')}`;
    let payUrl: string;
    let providerTradeNo: string | undefined;
    if (g.live) {
      try {
        const r = await g.createCharge({ outTradeNo, amount: String(amount), currency: dto.currency ?? 'CNY', description: `SupplyBridge ${dto.purpose}`, returnUrl: dto.returnUrl });
        payUrl = r.payUrl; providerTradeNo = r.providerTradeNo;
      } catch (e) {
        if (e instanceof RequiresManualError) throw new ForbiddenException(e.message);
        throw e;
      }
    } else if (this.sandbox) {
      payUrl = `sandbox://pay/${outTradeNo}`;
    } else {
      throw new ForbiddenException(`未配置 ${dto.provider} 凭据且未开启支付沙箱（PAYMENTS_SANDBOX=1）`);
    }
    const tx = await this.prisma.paymentTransaction.create({
      data: { tenantId, provider: dto.provider, outTradeNo, purpose: dto.purpose, amount: D(amount), currency: dto.currency ?? 'CNY', status: 'PENDING', payUrl, providerTradeNo: providerTradeNo ?? null },
    });
    return { outTradeNo: tx.outTradeNo, payUrl: tx.payUrl, status: tx.status, sandbox: !g.live };
  }

  /** 支付回调：验签 → 置 PAID → 订阅用途自动续费。 */
  async handleWebhook(provider: string, rawBody: string, signature: string | undefined, body: { outTradeNo?: string; status?: string; providerTradeNo?: string }) {
    const g = this.gateways[provider];
    if (!g) throw new BadRequestException('未知支付渠道');
    const outTradeNo = body.outTradeNo;
    if (!outTradeNo) throw new BadRequestException('缺少 outTradeNo');
    const tx = await this.prisma.paymentTransaction.findUnique({ where: { outTradeNo } });
    if (!tx) throw new NotFoundException('交易不存在');
    let ok: boolean;
    if (g.live) {
      try { ok = await g.verifyWebhook(rawBody, signature); }
      catch (e) { if (e instanceof RequiresManualError) throw new ForbiddenException(e.message); throw e; }
    } else if (this.sandbox) {
      ok = signature === sandboxSignature(outTradeNo, body.status ?? 'paid', this.sandboxSecret);
    } else {
      throw new ForbiddenException('未配置凭据且未开沙箱，拒绝回调');
    }
    if (!ok) throw new ForbiddenException('支付回调验签失败');
    if ((body.status ?? 'paid') !== 'paid') return tx;
    const updated = await this.prisma.paymentTransaction.update({
      where: { outTradeNo },
      data: { status: 'PAID', paidAt: new Date(), providerTradeNo: body.providerTradeNo ?? tx.providerTradeNo },
    });
    if (tx.purpose === 'subscription') await this.billing.renew(tx.tenantId, 30);
    return updated;
  }

  async refund(tenantId: string, outTradeNo: string, amount?: string | number) {
    const tx = await this.prisma.paymentTransaction.findFirst({ where: { outTradeNo, tenantId } });
    if (!tx) throw new NotFoundException('交易不存在');
    if (tx.status !== 'PAID') throw new BadRequestException('仅已支付交易可退款');
    const g = this.gateways[tx.provider];
    const refundAmount = amount !== undefined ? Number(amount) : Number(tx.amount);
    if (g.live) {
      try { await g.refund({ outTradeNo, providerTradeNo: tx.providerTradeNo ?? undefined, amount: String(refundAmount), currency: tx.currency }); }
      catch (e) {
        if (e instanceof RequiresManualError || e instanceof UnsupportedError) throw new ForbiddenException(e.message);
        throw e;
      }
    } else if (!this.sandbox) {
      throw new ForbiddenException('未配置凭据且未开沙箱，拒绝退款');
    }
    return this.prisma.paymentTransaction.update({ where: { outTradeNo }, data: { status: 'REFUNDED' } });
  }

  list(tenantId: string) {
    return this.prisma.paymentTransaction.findMany({ where: { tenantId }, orderBy: { createdAt: 'desc' }, take: 100 });
  }
}
// SupplyBridge (c) 2026 www.djkz.top | 开发者: 微信 XTZDDJ / QQ 248197309 / admin@djkz.top
import { Body, Controller, Get, Param, Post, Put, Req } from '@nestjs/common';
import { Public, Roles } from '../auth/decorators/auth.decorators';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import type { AccessTokenPayload } from '../auth/auth.types';
import { PaymentsService, type CreateChargeDto, type PurchasePlanDto } from './payments.service';

@Controller('payments')
export class PaymentsController {
  constructor(private readonly payments: PaymentsService) {}

  @Get('providers')
  providers() {
    return this.payments.providers();
  }

  @Roles('MERCHANT_ADMIN')
  @Post('charge')
  charge(@CurrentUser() user: AccessTokenPayload, @Body() dto: CreateChargeDto) {
    return this.payments.createCharge(user.tenantId, dto);
  }

  /** 租户自助购买/续费套餐（回调成功自动开通）。 */
  @Roles('MERCHANT_ADMIN')
  @Post('purchase')
  purchase(@CurrentUser() user: AccessTokenPayload, @Body() dto: PurchasePlanDto) {
    return this.payments.purchasePlan(user.tenantId, dto);
  }

  /** 沙箱演示：模拟渠道回调成功。 */
  @Roles('MERCHANT_ADMIN')
  @Post('sandbox-confirm')
  sandboxConfirm(@CurrentUser() user: AccessTokenPayload, @Body() dto: { outTradeNo: string }) {
    return this.payments.sandboxConfirm(user.tenantId, dto.outTradeNo);
  }

  @Public()
  @Post('webhook/:provider')
  webhook(@Param('provider') provider: string, @Req() req: { rawBody?: Buffer; body: unknown; headers: Record<string, string | undefined> }) {
    const raw = req.rawBody ? req.rawBody.toString('utf8') : JSON.stringify(req.body ?? {});
    const sig = req.headers['stripe-signature'] ?? req.headers['wechatpay-signature'] ?? req.headers['x-sb-signature'];
    return this.payments.handleWebhook(provider, raw, sig, (req.body ?? {}) as { outTradeNo?: string; status?: string; providerTradeNo?: string }, req.headers);
  }

  @Roles('MERCHANT_ADMIN')
  @Post('refund')
  refund(@CurrentUser() user: AccessTokenPayload, @Body() dto: { outTradeNo: string; amount?: string | number }) {
    return this.payments.refund(user.tenantId, dto.outTradeNo, dto.amount);
  }

  @Roles('MERCHANT_ADMIN', 'MERCHANT_STAFF')
  @Get('transactions')
  list(@CurrentUser() user: AccessTokenPayload) {
    return this.payments.list(user.tenantId);
  }

  // ── 平台超管：支付网关配置 ─────────────────────────────
  @Roles('PLATFORM_ADMIN')
  @Get('admin/config')
  adminConfig() {
    return this.payments.adminConfig();
  }

  @Roles('PLATFORM_ADMIN')
  @Put('admin/config/:provider')
  setAdminConfig(@Param('provider') provider: string, @Body() dto: { enabled?: boolean; config?: Record<string, string> }) {
    return this.payments.setAdminConfig(provider, dto);
  }

  @Roles('PLATFORM_ADMIN')
  @Post('admin/sandbox')
  setSandbox(@Body() dto: { enabled: boolean | null }) {
    return this.payments.setSandbox(dto.enabled);
  }
}
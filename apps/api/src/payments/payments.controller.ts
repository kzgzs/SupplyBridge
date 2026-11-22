// SupplyBridge (c) 2026 www.djkz.top | 开发者: 微信 XTZDDJ / QQ 248197309 / admin@djkz.top
import { Body, Controller, Get, Param, Post, Req } from '@nestjs/common';
import { Public, Roles } from '../auth/decorators/auth.decorators';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import type { AccessTokenPayload } from '../auth/auth.types';
import { PaymentsService, type CreateChargeDto } from './payments.service';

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

  @Public()
  @Post('webhook/:provider')
  webhook(@Param('provider') provider: string, @Req() req: { rawBody?: Buffer; body: unknown; headers: Record<string, string | undefined> }) {
    const raw = req.rawBody ? req.rawBody.toString('utf8') : JSON.stringify(req.body ?? {});
    const sig = req.headers['stripe-signature'] ?? req.headers['x-sb-signature'];
    return this.payments.handleWebhook(provider, raw, sig, (req.body ?? {}) as { outTradeNo?: string; status?: string; providerTradeNo?: string });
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
}
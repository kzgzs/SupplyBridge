// SupplyBridge (c) 2026 www.djkz.top | 开发者: 微信 XTZDDJ / QQ 248197309 / admin@djkz.top
import { Body, Controller, Get, Param, Post, Query } from '@nestjs/common';
import { Roles } from '../auth/decorators/auth.decorators';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import type { AccessTokenPayload } from '../auth/auth.types';
import { PricingService, type SuggestDto } from './pricing.service';

@Controller('pricing')
@Roles('MERCHANT_ADMIN', 'MERCHANT_STAFF')
export class PricingController {
  constructor(private readonly pricing: PricingService) {}

  @Post('suggest')
  suggest(@CurrentUser() user: AccessTokenPayload, @Body() dto: SuggestDto) {
    return this.pricing.suggest(user.tenantId, dto);
  }

  @Post('mappings/:id/suggest')
  suggestMapping(
    @CurrentUser() user: AccessTokenPayload,
    @Param('id') id: string,
    @Body() dto: { targetMarginRate: string | number; weight?: number; remote?: boolean; freightOverride?: string | number },
  ) {
    return this.pricing.suggestForMapping(user.tenantId, id, dto.targetMarginRate, dto);
  }

  @Post('batch')
  batch(@CurrentUser() user: AccessTokenPayload, @Body() dto: { targetMarginRate: string | number; mappingIds?: string[]; weight?: number; remote?: boolean }) {
    return this.pricing.batchSuggest(user.tenantId, dto);
  }

  @Get('drift')
  drift(@CurrentUser() user: AccessTokenPayload, @Query('tolerance') tolerance?: string) {
    return this.pricing.priceDrift(user.tenantId, tolerance ? Number(tolerance) : 0.01);
  }
}
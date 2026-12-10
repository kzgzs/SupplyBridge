// SupplyBridge (c) 2026 www.djkz.top | 开发者: 微信 XTZDDJ / QQ 248197309 / admin@djkz.top
import { Body, Controller, Delete, Get, Param, Patch, Post } from '@nestjs/common';
import { Public, Roles } from '../auth/decorators/auth.decorators';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import type { AccessTokenPayload } from '../auth/auth.types';
import { BillingService, type OnboardDto, type PlanDto } from './billing.service';

@Controller('billing')
export class BillingController {
  constructor(private readonly billing: BillingService) {}

  @Public()
  @Post('onboard')
  onboard(@Body() dto: OnboardDto) {
    return this.billing.onboard(dto);
  }

  @Get('plans')
  plans() {
    return this.billing.listPlans();
  }

  @Roles('PLATFORM_ADMIN')
  @Post('plans')
  createPlan(@Body() dto: PlanDto) {
    return this.billing.createPlan(dto);
  }

  @Roles('PLATFORM_ADMIN')
  @Patch('plans/:code')
  updatePlan(@Param('code') code: string, @Body() dto: Partial<PlanDto>) {
    return this.billing.updatePlan(code, dto);
  }

  @Roles('PLATFORM_ADMIN')
  @Delete('plans/:code')
  deletePlan(@Param('code') code: string) {
    return this.billing.deletePlan(code);
  }

  @Get('subscription')
  subscription(@CurrentUser() user: AccessTokenPayload) {
    return this.billing.getSubscription(user.tenantId);
  }

  @Roles('PLATFORM_ADMIN')
  @Post('subscription/assign')
  assign(@Body() dto: { tenantId: string; planCode: string; periodDays?: number; status?: 'TRIALING' | 'ACTIVE' }) {
    return this.billing.assignPlan(dto.tenantId, dto.planCode, dto.periodDays ?? 30, dto.status ?? 'ACTIVE');
  }

  @Roles('MERCHANT_ADMIN', 'PLATFORM_ADMIN')
  @Post('subscription/renew')
  renew(@CurrentUser() user: AccessTokenPayload, @Body() dto: { periodDays?: number }) {
    return this.billing.renew(user.tenantId, dto?.periodDays ?? 30);
  }

  @Roles('PLATFORM_ADMIN')
  @Post('expire-overdue')
  expire() {
    return this.billing.expireOverdue();
  }
}
// SupplyBridge (c) 2026 www.djkz.top | 开发者: 微信 XTZDDJ / QQ 248197309 / admin@djkz.top
import { Body, Controller, Delete, Get, Param, Patch, Post, Query } from '@nestjs/common';
import { Roles } from '../auth/decorators/auth.decorators';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import type { AccessTokenPayload } from '../auth/auth.types';
import { OpenApiService } from './openapi.service';

/** 开放平台管理面（控制台 JWT 鉴权，仅管理员）：Key / 事件订阅 / 投递日志。 */
@Controller('openapi')
@Roles('PLATFORM_ADMIN', 'MERCHANT_ADMIN')
export class OpenApiController {
  constructor(private readonly openapi: OpenApiService) {}

  @Post('keys')
  createKey(@CurrentUser() user: AccessTokenPayload, @Body() dto: { name: string }) {
    return this.openapi.createKey(user.tenantId, dto.name);
  }

  @Get('keys')
  listKeys(@CurrentUser() user: AccessTokenPayload) {
    return this.openapi.listKeys(user.tenantId);
  }

  @Post('keys/:id/revoke')
  revokeKey(@CurrentUser() user: AccessTokenPayload, @Param('id') id: string) {
    return this.openapi.revokeKey(user.tenantId, id);
  }

  @Post('subscriptions')
  createSubscription(@CurrentUser() user: AccessTokenPayload, @Body() dto: { url: string; events?: string[] }) {
    return this.openapi.createSubscription(user.tenantId, dto);
  }

  @Get('subscriptions')
  listSubscriptions(@CurrentUser() user: AccessTokenPayload) {
    return this.openapi.listSubscriptions(user.tenantId);
  }

  @Patch('subscriptions/:id')
  updateSubscription(@CurrentUser() user: AccessTokenPayload, @Param('id') id: string, @Body() dto: { url?: string; events?: string[]; enabled?: boolean }) {
    return this.openapi.updateSubscription(user.tenantId, id, dto);
  }

  @Delete('subscriptions/:id')
  removeSubscription(@CurrentUser() user: AccessTokenPayload, @Param('id') id: string) {
    return this.openapi.removeSubscription(user.tenantId, id);
  }

  @Get('deliveries')
  deliveries(@CurrentUser() user: AccessTokenPayload, @Query('limit') limit?: string) {
    const parsed = Number(limit);
    return this.openapi.deliveries(user.tenantId, Number.isFinite(parsed) && parsed > 0 ? parsed : 50);
  }
}
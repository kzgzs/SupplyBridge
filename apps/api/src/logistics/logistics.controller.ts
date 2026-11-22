// SupplyBridge (c) 2026 www.djkz.top | 开发者: 微信 XTZDDJ / QQ 248197309 / admin@djkz.top
import { Controller, Get, Param, Post } from '@nestjs/common';
import { Roles } from '../auth/decorators/auth.decorators';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import type { AccessTokenPayload } from '../auth/auth.types';
import { LogisticsService } from './logistics.service';

@Controller('logistics')
@Roles('MERCHANT_ADMIN', 'MERCHANT_STAFF')
export class LogisticsController {
  constructor(private readonly logistics: LogisticsService) {}

  @Get('shipments/:id/events')
  events(@CurrentUser() user: AccessTokenPayload, @Param('id') id: string) {
    return this.logistics.list(user.tenantId, id);
  }

  @Post('shipments/:id/refresh')
  refresh(@CurrentUser() user: AccessTokenPayload, @Param('id') id: string) {
    return this.logistics.refresh(user.tenantId, id);
  }
}
// SupplyBridge (c) 2026 www.djkz.top | 开发者: 微信 XTZDDJ / QQ 248197309 / admin@djkz.top
import { Body, Controller, Delete, Get, Param, Patch, Post, Query } from '@nestjs/common';
import { Roles } from '../auth/decorators/auth.decorators';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import type { AccessTokenPayload } from '../auth/auth.types';
import { NotificationsService, type ChannelDto } from './notifications.service';

@Controller('notifications')
@Roles('MERCHANT_ADMIN', 'MERCHANT_STAFF')
export class NotificationsController {
  constructor(private readonly notifications: NotificationsService) {}

  @Get('channels')
  list(@CurrentUser() user: AccessTokenPayload) {
    return this.notifications.list(user.tenantId);
  }

  @Post('channels')
  create(@CurrentUser() user: AccessTokenPayload, @Body() dto: ChannelDto) {
    return this.notifications.create(user.tenantId, dto);
  }

  @Patch('channels/:id')
  update(@CurrentUser() user: AccessTokenPayload, @Param('id') id: string, @Body() dto: Partial<ChannelDto>) {
    return this.notifications.update(user.tenantId, id, dto);
  }

  @Delete('channels/:id')
  remove(@CurrentUser() user: AccessTokenPayload, @Param('id') id: string) {
    return this.notifications.remove(user.tenantId, id);
  }

  @Get('logs')
  logs(@CurrentUser() user: AccessTokenPayload, @Query('limit') limit?: string) {
    return this.notifications.logs(user.tenantId, limit ? Number(limit) : 50);
  }

  @Post('dispatch')
  dispatch(@CurrentUser() user: AccessTokenPayload, @Body() dto: { event: string; payload?: Record<string, unknown> }) {
    return this.notifications.dispatch(user.tenantId, dto.event, dto.payload ?? {});
  }
}
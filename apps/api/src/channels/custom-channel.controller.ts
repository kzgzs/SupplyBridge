// SupplyBridge (c) 2026 www.djkz.top | 开发者: 微信 XTZDDJ / QQ 248197309 / admin@djkz.top
import { Body, Controller, Get, Post, Put } from '@nestjs/common';
import { Roles } from '../auth/decorators/auth.decorators';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import type { AccessTokenPayload } from '../auth/auth.types';
import { CustomChannelService, type CustomChannelConfigDto } from './custom-channel.service';

@Controller('channels/custom')
export class CustomChannelController {
  constructor(private readonly service: CustomChannelService) {}

  @Roles('MERCHANT_ADMIN')
  @Get('config')
  getConfig(@CurrentUser() user: AccessTokenPayload) {
    return this.service.getConfig(user.tenantId);
  }

  @Roles('MERCHANT_ADMIN')
  @Put('config')
  saveConfig(@CurrentUser() user: AccessTokenPayload, @Body() dto: CustomChannelConfigDto) {
    return this.service.saveConfig(user.tenantId, dto, user.sub);
  }

  @Roles('MERCHANT_ADMIN')
  @Post('test')
  test(@CurrentUser() user: AccessTokenPayload) {
    return this.service.test(user.tenantId);
  }

  @Roles('MERCHANT_ADMIN')
  @Post('import-products')
  importProducts(@CurrentUser() user: AccessTokenPayload) {
    return this.service.importProducts(user.tenantId, user.sub);
  }
}
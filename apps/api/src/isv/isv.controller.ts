// SupplyBridge (c) 2026 www.djkz.top | 开发者: 微信 XTZDDJ / QQ 248197309 / admin@djkz.top
import { Body, Controller, Get, Post, Put } from '@nestjs/common';
import { Roles } from '../auth/decorators/auth.decorators';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import type { AccessTokenPayload } from '../auth/auth.types';
import { IsvService, type IsvConfigDto } from './isv.service';

@Controller('isv')
export class IsvController {
  constructor(private readonly isv: IsvService) {}

  @Roles('PLATFORM_ADMIN')
  @Get('config')
  config() {
    return this.isv.getConfig();
  }

  @Roles('PLATFORM_ADMIN')
  @Put('config')
  setConfig(@Body() dto: IsvConfigDto) {
    return this.isv.setConfig(dto);
  }

  @Get('authorization-guide')
  guide(@CurrentUser() user: AccessTokenPayload) {
    return this.isv.authorizationGuide(user.tenantId);
  }

  @Roles('PLATFORM_ADMIN')
  @Post('reveal-secret')
  reveal() {
    return this.isv.revealSecret();
  }
}
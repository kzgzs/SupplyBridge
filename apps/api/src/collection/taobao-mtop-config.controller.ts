// SupplyBridge (c) 2026 www.djkz.top | 开发者: 微信 XTZDDJ / QQ 248197309 / admin@djkz.top
import { Body, Controller, Get, Put } from '@nestjs/common';
import { Roles } from '../auth/decorators/auth.decorators';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import type { AccessTokenPayload } from '../auth/auth.types';
import { TaobaoMtopConfigService, type TaobaoMtopConfigDto } from './taobao-mtop-config.service';

@Controller('collection/taobao-config')
@Roles('PLATFORM_ADMIN', 'MERCHANT_ADMIN')
export class TaobaoMtopConfigController {
  constructor(private readonly service: TaobaoMtopConfigService) {}

  @Get()
  getConfig(@CurrentUser() user: AccessTokenPayload) {
    return this.service.getConfig(user.tenantId);
  }

  @Put()
  saveConfig(@CurrentUser() user: AccessTokenPayload, @Body() dto: TaobaoMtopConfigDto) {
    return this.service.saveConfig(user.tenantId, dto, user.sub);
  }
}

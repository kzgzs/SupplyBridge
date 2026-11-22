// SupplyBridge (c) 2026 www.djkz.top | 开发者: 微信 XTZDDJ / QQ 248197309 / admin@djkz.top
import { Body, Controller, Delete, Get, Param, Patch, Post } from '@nestjs/common';
import { Roles } from '../auth/decorators/auth.decorators';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import type { AccessTokenPayload } from '../auth/auth.types';
import { FreightService, type FreightTemplateDto } from './freight.service';

@Controller('freight')
@Roles('MERCHANT_ADMIN', 'MERCHANT_STAFF')
export class FreightController {
  constructor(private readonly freight: FreightService) {}

  @Get('templates')
  list(@CurrentUser() user: AccessTokenPayload) {
    return this.freight.list(user.tenantId);
  }

  @Post('templates')
  create(@CurrentUser() user: AccessTokenPayload, @Body() dto: FreightTemplateDto) {
    return this.freight.create(user.tenantId, dto);
  }

  @Patch('templates/:id')
  update(@CurrentUser() user: AccessTokenPayload, @Param('id') id: string, @Body() dto: Partial<FreightTemplateDto>) {
    return this.freight.update(user.tenantId, id, dto);
  }

  @Delete('templates/:id')
  remove(@CurrentUser() user: AccessTokenPayload, @Param('id') id: string) {
    return this.freight.remove(user.tenantId, id);
  }

  @Post('estimate')
  estimate(@CurrentUser() user: AccessTokenPayload, @Body() dto: { weight?: number; orderAmount?: number; remote?: boolean }) {
    return this.freight.estimate(user.tenantId, dto ?? {});
  }
}
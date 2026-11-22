// SupplyBridge (c) 2026 www.djkz.top | 开发者: 微信 XTZDDJ / QQ 248197309 / admin@djkz.top
import { Controller, Get, Post } from '@nestjs/common';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { Roles } from '../auth/decorators/auth.decorators';
import type { AccessTokenPayload } from '../auth/auth.types';
import { AfterSalesConsistencyService } from './after-sales-consistency.service';

@Controller('operations/after-sales-consistency')
export class AfterSalesConsistencyController {
  constructor(private readonly consistency: AfterSalesConsistencyService) {}

  @Get()
  @Roles('PLATFORM_ADMIN', 'MERCHANT_ADMIN', 'MERCHANT_STAFF')
  inspect(@CurrentUser() user: AccessTokenPayload) {
    return this.consistency.inspect(user);
  }

  @Post('run')
  @Roles('PLATFORM_ADMIN', 'MERCHANT_ADMIN')
  run(@CurrentUser() user: AccessTokenPayload) {
    return this.consistency.inspect(user);
  }
}

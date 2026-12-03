// SupplyBridge (c) 2026 www.djkz.top | 开发者: 微信 XTZDDJ / QQ 248197309 / admin@djkz.top
import { Controller, Get } from '@nestjs/common';
import { Roles } from '../auth/decorators/auth.decorators';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import type { AccessTokenPayload } from '../auth/auth.types';
import { InsightsService } from './insights.service';

@Controller('insights')
@Roles('MERCHANT_ADMIN', 'MERCHANT_STAFF')
export class InsightsController {
  constructor(private readonly insights: InsightsService) {}

  @Get('supplier-scorecard')
  scorecard(@CurrentUser() user: AccessTokenPayload) {
    return this.insights.supplierScorecard(user.tenantId);
  }

  @Get('listing-priority')
  listingPriority(@CurrentUser() user: AccessTokenPayload) {
    return this.insights.listingPriority(user.tenantId);
  }
}
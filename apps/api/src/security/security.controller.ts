// SupplyBridge (c) 2026 www.djkz.top | 开发者: 微信 XTZDDJ / QQ 248197309 / admin@djkz.top
import { Controller, Get, Param, Post, Query } from '@nestjs/common';
import { Roles } from '../auth/decorators/auth.decorators';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import type { AccessTokenPayload } from '../auth/auth.types';
import { SecurityService } from './security.service';

@Controller('security')
@Roles('MERCHANT_ADMIN')
export class SecurityController {
  constructor(private readonly security: SecurityService) {}

  @Post('stores/:id/rotate-key')
  rotate(@CurrentUser() user: AccessTokenPayload, @Param('id') id: string) {
    return this.security.rotateStoreApiKey(user.tenantId, id, user.sub);
  }

  @Get('stores/:id/key-freshness')
  freshness(@CurrentUser() user: AccessTokenPayload, @Param('id') id: string, @Query('maxAgeDays') maxAgeDays?: string) {
    return this.security.assertApiKeyFresh(user.tenantId, id, maxAgeDays ? Number(maxAgeDays) : 90);
  }

  @Get('audit-trail')
  audit(@CurrentUser() user: AccessTokenPayload, @Query('limit') limit?: string) {
    return this.security.auditTrail(user.tenantId, limit ? Number(limit) : 50);
  }
}
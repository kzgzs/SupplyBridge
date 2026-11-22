// SupplyBridge (c) 2026 www.djkz.top | 开发者: 微信 XTZDDJ / QQ 248197309 / admin@djkz.top
import { Module } from '@nestjs/common';
import { PasswordService } from '../auth/password.service';
import { TenantMembersController } from './tenant-members.controller';
import { TenantMembersService } from './tenant-members.service';

@Module({
  controllers: [TenantMembersController],
  providers: [TenantMembersService, PasswordService],
})
export class TenantMembersModule {}

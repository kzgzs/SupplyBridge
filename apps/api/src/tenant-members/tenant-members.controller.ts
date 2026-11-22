// SupplyBridge (c) 2026 www.djkz.top | 开发者: 微信 XTZDDJ / QQ 248197309 / admin@djkz.top
import { Body, Controller, Delete, Get, Param, Patch, Post } from '@nestjs/common';
import { Roles } from '../auth/decorators/auth.decorators';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import type { AccessTokenPayload } from '../auth/auth.types';
import { CreateMemberDto, UpdateMemberDto } from './dto/tenant-members.dto';
import { TenantMembersService } from './tenant-members.service';

@Controller('tenant-members')
@Roles('MERCHANT_ADMIN')
export class TenantMembersController {
  constructor(private readonly members: TenantMembersService) {}

  @Get()
  list(@CurrentUser() user: AccessTokenPayload) {
    return this.members.list(user.tenantId);
  }

  @Post()
  create(@CurrentUser() user: AccessTokenPayload, @Body() dto: CreateMemberDto) {
    return this.members.create(user.tenantId, dto);
  }

  @Patch(':id')
  update(
    @CurrentUser() user: AccessTokenPayload,
    @Param('id') id: string,
    @Body() dto: UpdateMemberDto,
  ) {
    return this.members.update(user.tenantId, id, user.membershipId, dto);
  }

  @Delete(':id')
  remove(@CurrentUser() user: AccessTokenPayload, @Param('id') id: string) {
    return this.members.remove(user.tenantId, id, user.membershipId);
  }
}

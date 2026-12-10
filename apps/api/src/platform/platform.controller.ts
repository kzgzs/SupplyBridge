// SupplyBridge (c) 2026 www.djkz.top | 开发者: 微信 XTZDDJ / QQ 248197309 / admin@djkz.top
import { Body, Controller, Delete, Get, Param, Patch, Post, Put } from '@nestjs/common';
import { Roles } from '../auth/decorators/auth.decorators';
import { Public } from '../auth/decorators/auth.decorators';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import type { AccessTokenPayload } from '../auth/auth.types';
import { PlatformService } from './platform.service';
import { AdjustServicePeriodDto, CreateTenantDto, UpdatePlatformSettingsDto, UpdateTenantDto, UpdateTenantNoteDto, UpdateTenantStatusDto } from './dto/platform.dto';

@Controller('platform')
export class PlatformController {
  constructor(private readonly platform: PlatformService) {}

  /** 登录页/SEO 用的公开设置（无敏感信息） */
  @Public()
  @Get('public-settings')
  publicSettings() {
    return this.platform.publicSettings();
  }

  @Roles('PLATFORM_ADMIN')
  @Get('settings')
  settings() {
    return this.platform.getSettings();
  }

  @Roles('PLATFORM_ADMIN')
  @Put('settings')
  update(@CurrentUser() user: AccessTokenPayload, @Body() dto: UpdatePlatformSettingsDto) {
    return this.platform.updateSettings(dto, user.sub);
  }

  @Roles('PLATFORM_ADMIN')
  @Get('tenants')
  tenants() {
    return this.platform.listTenants();
  }

  @Roles('PLATFORM_ADMIN')
  @Post('tenants')
  createTenant(@CurrentUser() user: AccessTokenPayload, @Body() dto: CreateTenantDto) {
    return this.platform.createTenant(dto, user.sub);
  }

  @Roles('PLATFORM_ADMIN')
  @Patch('tenants/:id')
  tenantUpdate(@CurrentUser() user: AccessTokenPayload, @Param('id') id: string, @Body() dto: UpdateTenantDto) {
    return this.platform.updateTenant(id, dto, user.sub);
  }

  @Roles('PLATFORM_ADMIN')
  @Patch('tenants/:id/status')
  tenantStatus(@CurrentUser() user: AccessTokenPayload, @Param('id') id: string, @Body() dto: UpdateTenantStatusDto) {
    return this.platform.updateTenantStatus(id, dto.status, user.sub);
  }

  @Roles('PLATFORM_ADMIN')
  @Patch('tenants/:id/note')
  tenantNote(@CurrentUser() user: AccessTokenPayload, @Param('id') id: string, @Body() dto: UpdateTenantNoteDto) {
    return this.platform.updateTenantNote(id, dto.note, user.sub);
  }

  @Roles('PLATFORM_ADMIN')
  @Patch('tenants/:id/service-period')
  tenantServicePeriod(@CurrentUser() user: AccessTokenPayload, @Param('id') id: string, @Body() dto: AdjustServicePeriodDto) {
    return this.platform.adjustServicePeriod(id, dto.days, dto.planCode, user.sub);
  }

  @Roles('PLATFORM_ADMIN')
  @Delete('tenants/:id')
  deleteTenant(@CurrentUser() user: AccessTokenPayload, @Param('id') id: string) {
    return this.platform.deleteTenant(id, user.sub);
  }

  @Roles('PLATFORM_ADMIN')
  @Post('clear-cache')
  clearCache(@CurrentUser() user: AccessTokenPayload) {
    return this.platform.clearCache(user.sub);
  }

  @Roles('PLATFORM_ADMIN')
  @Post('smtp-test')
  smtpTest(@CurrentUser() user: AccessTokenPayload) {
    return this.platform.testSmtp(user.sub);
  }
}
// SupplyBridge (c) 2026 www.djkz.top | 开发者: 微信 XTZDDJ / QQ 248197309 / admin@djkz.top
import { Body, Controller, Delete, Get, Param, Patch, Post, Put, Query } from '@nestjs/common';
import { Roles } from '../auth/decorators/auth.decorators';
import { Public } from '../auth/decorators/auth.decorators';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import type { AccessTokenPayload } from '../auth/auth.types';
import { IntegrationsService } from './integrations.service';
import {
  AlibabaOAuthCallbackQuery,
  CreateManualAlibabaAccountDto,
  SetLiveProcurementDto,
  SetSupplierDefaultAccountDto,
  StartAlibabaOAuthDto,
  TestAlibabaAccountDto,
  UpdateSharedScopeDto,
  UpsertSupplierStoreBindingDto,
} from './dto';

@Controller('integrations/1688')
export class IntegrationsController {
  constructor(private readonly integrations: IntegrationsService) {}

  @Get()
  list(@CurrentUser() user: AccessTokenPayload) {
    return this.integrations.listAccounts(user);
  }

  @Post('authorize')
  @Roles('PLATFORM_ADMIN', 'MERCHANT_ADMIN', 'MERCHANT_STAFF')
  authorize(@CurrentUser() user: AccessTokenPayload, @Body() dto: StartAlibabaOAuthDto) {
    return this.integrations.startAuthorization(user, dto.label);
  }

  @Get('callback')
  @Public()
  callback(@Query() query: AlibabaOAuthCallbackQuery) {
    return this.integrations.handleCallback(query.code, query.state);
  }

  @Post(':id/test')
  @Roles('PLATFORM_ADMIN', 'MERCHANT_ADMIN', 'MERCHANT_STAFF')
  test(@CurrentUser() user: AccessTokenPayload, @Param('id') id: string) {
    return this.integrations.testAuthorization(user, id);
  }

  @Post(':id/refresh')
  @Roles('PLATFORM_ADMIN', 'MERCHANT_ADMIN', 'MERCHANT_STAFF')
  refresh(@CurrentUser() user: AccessTokenPayload, @Param('id') id: string) {
    return this.integrations.refresh(user, id);
  }

  @Delete(':id')
  @Roles('PLATFORM_ADMIN', 'MERCHANT_ADMIN')
  revoke(@CurrentUser() user: AccessTokenPayload, @Param('id') id: string) {
    return this.integrations.revoke(user, id);
  }

  /** 第四十五阶段：租户级账号跨商店共享开关，仅商家管理员可修改，服务端记录前后值审计。 */
  @Patch(':id/shared-scope')
  @Roles('PLATFORM_ADMIN', 'MERCHANT_ADMIN')
  updateSharedScope(
    @CurrentUser() user: AccessTokenPayload,
    @Param('id') id: string,
    @Body() dto: UpdateSharedScopeDto,
  ) {
    return this.integrations.setSharedAcrossStores(user, id, dto.sharedAcrossStores);
  }

  /**
   * 第四十六阶段：绑定管理页选项（商店/供应商/1688 账号），只读、租户内、凭据字段不出后端。
   * 商家职员可读；所有写操作仍由 MERCHANT_ADMIN 专属接口与 RolesGuard 强制。
   */
  @Get('binding-options')
  @Roles('PLATFORM_ADMIN', 'MERCHANT_ADMIN', 'MERCHANT_STAFF')
  bindingOptions(@CurrentUser() user: AccessTokenPayload) {
    return this.integrations.getBindingOptions(user);
  }

  /** 第四十六阶段：租户内全部商店级绑定（含商店/供应商/账号安全展示字段）。 */
  @Get('store-bindings')
  @Roles('PLATFORM_ADMIN', 'MERCHANT_ADMIN', 'MERCHANT_STAFF')
  listAllStoreBindings(@CurrentUser() user: AccessTokenPayload) {
    return this.integrations.listAllStoreBindings(user);
  }

  @Get('suppliers/:supplierId/store-bindings')
  @Roles('PLATFORM_ADMIN', 'MERCHANT_ADMIN', 'MERCHANT_STAFF')
  listStoreBindings(@CurrentUser() user: AccessTokenPayload, @Param('supplierId') supplierId: string) {
    return this.integrations.listSupplierStoreBindings(user, supplierId);
  }

  /** 供应商 × 商店级账号绑定（解决同供应商跨商店使用不同 1688 账号），仅商家管理员可写。 */
  @Put('suppliers/:supplierId/store-bindings')
  @Roles('PLATFORM_ADMIN', 'MERCHANT_ADMIN')
  upsertStoreBinding(
    @CurrentUser() user: AccessTokenPayload,
    @Param('supplierId') supplierId: string,
    @Body() dto: UpsertSupplierStoreBindingDto,
  ) {
    return this.integrations.upsertSupplierStoreBinding(user, supplierId, dto);
  }

  @Delete('suppliers/:supplierId/store-bindings/:storeId')
  @Roles('PLATFORM_ADMIN', 'MERCHANT_ADMIN')
  deleteStoreBinding(
    @CurrentUser() user: AccessTokenPayload,
    @Param('supplierId') supplierId: string,
    @Param('storeId') storeId: string,
  ) {
    return this.integrations.deleteSupplierStoreBinding(user, supplierId, storeId);
  }

  /** 供应商租户级默认账号；传 null 解除。路由优先级低于商店级绑定。 */
  @Put('suppliers/:supplierId/default-account')
  @Roles('PLATFORM_ADMIN', 'MERCHANT_ADMIN')
  setDefaultAccount(
    @CurrentUser() user: AccessTokenPayload,
    @Param('supplierId') supplierId: string,
    @Body() dto: SetSupplierDefaultAccountDto,
  ) {
    return this.integrations.setSupplierDefaultAccount(user, supplierId, dto.integrationAccountId ?? null);
  }

  /** 第五十一阶段：手动录入商家自己的 1688 应用凭据（自用入驻，无需 OAuth）。 */
  @Post('accounts/manual')
  @Roles('PLATFORM_ADMIN', 'MERCHANT_ADMIN')
  createManualAccount(
    @CurrentUser() user: AccessTokenPayload,
    @Body() dto: CreateManualAlibabaAccountDto,
  ) {
    return this.integrations.createManualAccount(user, dto);
  }

  /** 第五十一阶段：远程验证手动账号（真实商品详情接口）。 */
  @Post(':id/verify')
  @Roles('PLATFORM_ADMIN', 'MERCHANT_ADMIN', 'MERCHANT_STAFF')
  verifyAccount(
    @CurrentUser() user: AccessTokenPayload,
    @Param('id') id: string,
    @Body() dto: TestAlibabaAccountDto,
  ) {
    return this.integrations.testAccount(user, id, dto.offerId);
  }

  /** 第五十一阶段：按供应商开启/关闭真实采购（开启前强制远程验证）。 */
  @Put('suppliers/:supplierId/live-procurement')
  @Roles('PLATFORM_ADMIN', 'MERCHANT_ADMIN')
  setLiveProcurement(
    @CurrentUser() user: AccessTokenPayload,
    @Param('supplierId') supplierId: string,
    @Body() dto: SetLiveProcurementDto,
  ) {
    return this.integrations.setLiveProcurement(user, supplierId, dto);
  }

  /** 第五十一阶段：读取供应商真实采购开关状态。 */
  @Get('suppliers/:supplierId/live-procurement')
  @Roles('PLATFORM_ADMIN', 'MERCHANT_ADMIN', 'MERCHANT_STAFF')
  getLiveProcurement(
    @CurrentUser() user: AccessTokenPayload,
    @Param('supplierId') supplierId: string,
  ) {
    return this.integrations.getLiveProcurementStatus(user, supplierId);
  }
}

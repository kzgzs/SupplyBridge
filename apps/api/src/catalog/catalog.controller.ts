// SupplyBridge (c) 2026 www.djkz.top | 开发者: 微信 XTZDDJ / QQ 248197309 / admin@djkz.top
import { Body, Controller, Delete, Get, Param, Patch, Post } from '@nestjs/common';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { Roles } from '../auth/decorators/auth.decorators';
import type { AccessTokenPayload } from '../auth/auth.types';
import { CatalogService } from './catalog.service';
import { UpdateMappingDto, UpdateSupplierProductDto, UpsertMappingDto } from './dto/catalog.dto';

const merchantRoles = () => Roles('PLATFORM_ADMIN', 'MERCHANT_ADMIN', 'MERCHANT_STAFF');
const merchantAdminRoles = () => Roles('PLATFORM_ADMIN', 'MERCHANT_ADMIN');

@Controller()
export class CatalogController {
  constructor(private readonly catalog: CatalogService) {}

  @Get('supplier-products')
  @merchantRoles()
  listProducts(@CurrentUser() user: AccessTokenPayload) {
    return this.catalog.listSupplierProducts(user.tenantId);
  }

  @Patch('supplier-products/:id')
  @merchantAdminRoles()
  updateProduct(
    @CurrentUser() user: AccessTokenPayload,
    @Param('id') id: string,
    @Body() dto: UpdateSupplierProductDto,
  ) {
    return this.catalog.updateSupplierProduct(user.tenantId, id, dto);
  }

  @Get('supplier-products/:id/price-history')
  @merchantRoles()
  priceHistory(@CurrentUser() user: AccessTokenPayload, @Param('id') id: string) {
    return this.catalog.priceHistory(user.tenantId, id);
  }

  @Get('product-mappings')
  @merchantRoles()
  listMappings(@CurrentUser() user: AccessTokenPayload) {
    return this.catalog.listMappings(user.tenantId);
  }

  @Post('product-mappings')
  @merchantAdminRoles()
  createMapping(@CurrentUser() user: AccessTokenPayload, @Body() dto: UpsertMappingDto) {
    return this.catalog.createMapping(user.tenantId, dto);
  }

  @Patch('product-mappings/:id')
  @merchantAdminRoles()
  updateMapping(
    @CurrentUser() user: AccessTokenPayload,
    @Param('id') id: string,
    @Body() dto: UpdateMappingDto,
  ) {
    return this.catalog.updateMapping(user.tenantId, id, dto);
  }

  @Delete('product-mappings/:id')
  @merchantAdminRoles()
  deleteMapping(@CurrentUser() user: AccessTokenPayload, @Param('id') id: string) {
    return this.catalog.deleteMapping(user.tenantId, id);
  }
}

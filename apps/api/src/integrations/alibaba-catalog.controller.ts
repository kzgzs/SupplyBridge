// SupplyBridge (c) 2026 www.djkz.top | 开发者: 微信 XTZDDJ / QQ 248197309 / admin@djkz.top
import { Body, Controller, Delete, Get, Param, Patch, Post, Query } from '@nestjs/common';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { Roles } from '../auth/decorators/auth.decorators';
import type { AccessTokenPayload } from '../auth/auth.types';
import { AlibabaCatalogService } from './alibaba-catalog.service';
import {
  ImportAlibabaOfferDto,
  QueryAlibabaOfferDto,
  UpdateAlibabaSpecMappingDto,
  UpsertAlibabaSpecMappingDto,
} from './catalog-dto';

const catalogReadRoles = () => Roles('PLATFORM_ADMIN', 'MERCHANT_ADMIN', 'MERCHANT_STAFF');
const catalogWriteRoles = () => Roles('PLATFORM_ADMIN', 'MERCHANT_ADMIN');

@Controller('integrations/1688/catalog')
export class AlibabaCatalogController {
  constructor(private readonly catalog: AlibabaCatalogService) {}

  @Get('offers')
  @catalogReadRoles()
  getOffer(@CurrentUser() user: AccessTokenPayload, @Query() query: QueryAlibabaOfferDto) {
    return this.catalog.getOffer(user, query.offerId);
  }

  @Post('import')
  @catalogWriteRoles()
  importOffer(@CurrentUser() user: AccessTokenPayload, @Body() dto: ImportAlibabaOfferDto) {
    return this.catalog.importOffer(user, dto);
  }

  @Post('spec-mappings')
  @catalogWriteRoles()
  createMapping(@CurrentUser() user: AccessTokenPayload, @Body() dto: UpsertAlibabaSpecMappingDto) {
    return this.catalog.createSpecMapping(user, dto);
  }

  @Patch('spec-mappings/:id')
  @catalogWriteRoles()
  updateMapping(
    @CurrentUser() user: AccessTokenPayload,
    @Param('id') id: string,
    @Body() dto: UpdateAlibabaSpecMappingDto,
  ) {
    return this.catalog.updateSpecMapping(user, id, dto);
  }

  @Delete('spec-mappings/:id')
  @catalogWriteRoles()
  deleteMapping(@CurrentUser() user: AccessTokenPayload, @Param('id') id: string) {
    return this.catalog.deleteSpecMapping(user, id);
  }

  @Get('spec-mappings/:id/check')
  @catalogReadRoles()
  checkMapping(@CurrentUser() user: AccessTokenPayload, @Param('id') id: string) {
    return this.catalog.checkMapping(user, id);
  }
}

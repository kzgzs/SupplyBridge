// SupplyBridge (c) 2026 www.djkz.top | 开发者: 微信 XTZDDJ / QQ 248197309 / admin@djkz.top
import { Body, Controller, Delete, Get, Param, Patch, Post } from '@nestjs/common';
import { Roles } from '../auth/decorators/auth.decorators';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import type { AccessTokenPayload } from '../auth/auth.types';
import { CollectionService } from './collection.service';
import { PublishService } from './publish.service';
import { CollectProductDto, ImportCollectedProductDto, PublishCollectedProductDto } from './collection.dto';

@Controller('collection')
@Roles('PLATFORM_ADMIN', 'MERCHANT_ADMIN', 'MERCHANT_STAFF')
export class CollectionController {
  constructor(
    private readonly collection: CollectionService,
    private readonly publishService: PublishService,
  ) {}

  @Post('collect')
  collect(@CurrentUser() user: AccessTokenPayload, @Body() dto: CollectProductDto) {
    return this.collection.collect(user.tenantId, dto.url);
  }

  @Post('import')
  importProduct(@CurrentUser() user: AccessTokenPayload, @Body() dto: ImportCollectedProductDto) {
    return this.collection.importProduct(user.tenantId, dto);
  }

  @Get()
  list(@CurrentUser() user: AccessTokenPayload) {
    return this.collection.list(user.tenantId);
  }

  @Get(':id')
  get(@CurrentUser() user: AccessTokenPayload, @Param('id') id: string) {
    return this.collection.get(user.tenantId, id);
  }

  @Patch('skus/:skuId/retail-price')
  updateRetailPrice(
    @CurrentUser() user: AccessTokenPayload,
    @Param('skuId') skuId: string,
    @Body() body: { retailPrice: number },
  ) {
    return this.collection.updateRetailPrice(user.tenantId, skuId, body.retailPrice);
  }

  @Post(':id/publish')
  publish(
    @CurrentUser() user: AccessTokenPayload,
    @Param('id') id: string,
    @Body() dto: PublishCollectedProductDto,
  ) {
    return this.publishService.publish(user.tenantId, id, dto.storeId);
  }

  @Delete(':id')
  remove(@CurrentUser() user: AccessTokenPayload, @Param('id') id: string) {
    return this.collection.remove(user.tenantId, id);
  }
}

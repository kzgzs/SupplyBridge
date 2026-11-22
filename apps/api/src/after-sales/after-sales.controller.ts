// SupplyBridge (c) 2026 www.djkz.top | 开发者: 微信 XTZDDJ / QQ 248197309 / admin@djkz.top
import { Body, Controller, Get, Param, Post } from '@nestjs/common';
import { Roles } from '../auth/decorators/auth.decorators';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import type { AccessTokenPayload } from '../auth/auth.types';
import { AfterSalesService } from './after-sales.service';
import {
  AfterSalesShipmentDto,
  CreateAfterSalesDto,
  ReviewAfterSalesDto,
  SupplierAfterSalesResultDto,
} from './dto';

@Controller('after-sales')
export class AfterSalesController {
  constructor(private readonly afterSales: AfterSalesService) {}

  @Get()
  @Roles('PLATFORM_ADMIN', 'MERCHANT_ADMIN', 'MERCHANT_STAFF')
  list(@CurrentUser() user: AccessTokenPayload) {
    return this.afterSales.list(user);
  }

  @Get('supplier/cases')
  @Roles('SUPPLIER_USER')
  supplierList(@CurrentUser() user: AccessTokenPayload) {
    return this.afterSales.supplierList(user);
  }

  @Get('supplier/:id')
  @Roles('SUPPLIER_USER')
  supplierGet(@CurrentUser() user: AccessTokenPayload, @Param('id') id: string) {
    return this.afterSales.supplierGet(user, id);
  }

  @Post('supplier/:id/result')
  @Roles('SUPPLIER_USER')
  supplierResult(
    @CurrentUser() user: AccessTokenPayload,
    @Param('id') id: string,
    @Body() dto: SupplierAfterSalesResultDto,
  ) {
    return this.afterSales.submitSupplierResult(user, id, dto);
  }

  @Get(':id')
  @Roles('PLATFORM_ADMIN', 'MERCHANT_ADMIN', 'MERCHANT_STAFF')
  get(@CurrentUser() user: AccessTokenPayload, @Param('id') id: string) {
    return this.afterSales.get(user, id);
  }

  @Post()
  @Roles('PLATFORM_ADMIN', 'MERCHANT_ADMIN', 'MERCHANT_STAFF')
  create(@CurrentUser() user: AccessTokenPayload, @Body() dto: CreateAfterSalesDto) {
    return this.afterSales.create(user, dto);
  }

  @Post(':id/review')
  @Roles('PLATFORM_ADMIN', 'MERCHANT_ADMIN')
  review(@CurrentUser() user: AccessTokenPayload, @Param('id') id: string, @Body() dto: ReviewAfterSalesDto) {
    return this.afterSales.review(user, id, dto);
  }

  @Post(':id/shipments')
  @Roles('PLATFORM_ADMIN', 'MERCHANT_ADMIN', 'MERCHANT_STAFF')
  shipment(@CurrentUser() user: AccessTokenPayload, @Param('id') id: string, @Body() dto: AfterSalesShipmentDto) {
    return this.afterSales.addShipment(user, id, dto);
  }

  @Post(':id/receive-return')
  @Roles('PLATFORM_ADMIN', 'MERCHANT_ADMIN', 'MERCHANT_STAFF')
  receiveReturn(@CurrentUser() user: AccessTokenPayload, @Param('id') id: string) {
    return this.afterSales.receiveReturn(user, id);
  }

  @Post(':id/complete')
  @Roles('PLATFORM_ADMIN', 'MERCHANT_ADMIN')
  complete(@CurrentUser() user: AccessTokenPayload, @Param('id') id: string) {
    return this.afterSales.complete(user, id);
  }
}

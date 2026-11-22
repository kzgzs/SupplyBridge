// SupplyBridge (c) 2026 www.djkz.top | 开发者: 微信 XTZDDJ / QQ 248197309 / admin@djkz.top
import { Controller, Get, Header, Query } from '@nestjs/common';
import { Roles } from '../auth/decorators/auth.decorators';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import type { AccessTokenPayload } from '../auth/auth.types';
import { ReportsService, type RangeDto } from './reports.service';

@Controller('reports')
@Roles('MERCHANT_ADMIN', 'MERCHANT_STAFF')
export class ReportsController {
  constructor(private readonly reports: ReportsService) {}

  @Get('summary')
  summary(@CurrentUser() user: AccessTokenPayload, @Query() q: RangeDto) {
    return this.reports.summary(user.tenantId, q);
  }

  @Get('by-store')
  byStore(@CurrentUser() user: AccessTokenPayload, @Query() q: RangeDto) {
    return this.reports.byStore(user.tenantId, q);
  }

  @Get('by-product')
  byProduct(@CurrentUser() user: AccessTokenPayload, @Query() q: RangeDto) {
    return this.reports.byProduct(user.tenantId, q);
  }

  @Get('timeseries')
  timeseries(@CurrentUser() user: AccessTokenPayload, @Query() q: RangeDto) {
    return this.reports.timeseries(user.tenantId, q);
  }

  @Get('export')
  @Header('Content-Type', 'text/csv; charset=utf-8')
  @Header('Content-Disposition', 'attachment; filename="supplybridge-export.csv"')
  export(@CurrentUser() user: AccessTokenPayload, @Query() q: RangeDto & { type?: 'orders' | 'products' }) {
    return this.reports.exportCsv(user.tenantId, q.type === 'products' ? 'products' : 'orders', q);
  }
}
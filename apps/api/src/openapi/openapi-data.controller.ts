// SupplyBridge (c) 2026 www.djkz.top | 开发者: 微信 XTZDDJ / QQ 248197309 / admin@djkz.top
import { Controller, Get, Query, Req, UseGuards } from '@nestjs/common';
import { Public } from '../auth/decorators/auth.decorators';
import { OpenApiKeyGuard, type OpenApiRequest } from './openapi-key.guard';
import { OpenApiService } from './openapi.service';

/** 开放 API 数据面（X-API-Key 鉴权，只读，租户隔离，不含客户隐私字段）。
 *  移动 H5 / 第三方系统可直接消费这些接口。 */
@Controller('openapi/v1')
@Public()
@UseGuards(OpenApiKeyGuard)
export class OpenApiDataController {
  constructor(private readonly openapi: OpenApiService) {}

  @Get('ping')
  ping(@Req() req: OpenApiRequest) {
    return { ok: true, tenantId: req.openApiTenantId, checkedAt: new Date().toISOString() };
  }

  @Get('orders')
  orders(@Req() req: OpenApiRequest, @Query('limit') limit?: string) {
    return this.openapi.orders(req.openApiTenantId!, this.parseLimit(limit));
  }

  @Get('purchase-orders')
  purchaseOrders(@Req() req: OpenApiRequest, @Query('limit') limit?: string) {
    return this.openapi.purchaseOrders(req.openApiTenantId!, this.parseLimit(limit));
  }

  private parseLimit(limit?: string): number {
    const parsed = Number(limit);
    return Number.isFinite(parsed) && parsed > 0 ? parsed : 50;
  }
}
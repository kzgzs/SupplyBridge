// SupplyBridge (c) 2026 www.djkz.top | 开发者: 微信 XTZDDJ / QQ 248197309 / admin@djkz.top
import { Controller, Get, Param, Query } from '@nestjs/common';
import { CurrentUser } from '../../../auth/decorators/current-user.decorator';
import { Roles } from '../../../auth/decorators/auth.decorators';
import type { AccessTokenPayload } from '../../../auth/auth.types';
import { Alibaba1688BridgeConnector } from './alibaba-1688-bridge.connector';

@Controller('integrations/1688/bridge')
export class AlibabaBridgeController {
  constructor(private readonly connector: Alibaba1688BridgeConnector) {}

  @Get('capabilities')
  @Roles('MERCHANT_ADMIN', 'MERCHANT_STAFF')
  capabilities() {
    return this.connector.describeCapabilities();
  }

  /**
   * 门禁只读视图：
   * - 不传 storeId 时返回租户内全部 WooCommerce 商店的聚合视图（逐商店枚举，不静默取第一家）；
   * - 传 storeId 时返回该权威商店的单店视图，storeId 经服务端租户归属校验。
   */
  @Get('gate')
  @Roles('MERCHANT_ADMIN', 'MERCHANT_STAFF')
  gate(@CurrentUser() user: AccessTokenPayload, @Query('storeId') storeId?: string) {
    return this.connector.describeGateStatus(user.tenantId, storeId || undefined);
  }

  /**
   * 连接测试必须显式指定商店（多商店租户禁止静默选店）；
   * 缺少 storeId 时连接器返回 INVALID_REQUEST / STORE_CONTEXT_REQUIRED。
   */
  @Get('test/:supplierId')
  @Roles('MERCHANT_ADMIN', 'MERCHANT_STAFF')
  test(
    @CurrentUser() user: AccessTokenPayload,
    @Param('supplierId') supplierId: string,
    @Query('storeId') storeId?: string,
  ) {
    return this.connector.testConnection({
      tenantId: user.tenantId,
      supplierId,
      storeId: storeId || undefined,
    });
  }
}

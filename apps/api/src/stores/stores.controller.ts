// SupplyBridge (c) 2026 www.djkz.top | 开发者: 微信 XTZDDJ / QQ 248197309 / admin@djkz.top
import { Body, Controller, Get, Param, Patch, Post } from '@nestjs/common';
import { Roles } from '../auth/decorators/auth.decorators';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import type { AccessTokenPayload } from '../auth/auth.types';
import { StoresService } from './stores.service';
import { CreateStoreDto } from './dto/store.dto';

@Controller('stores')
@Roles('MERCHANT_ADMIN', 'PLATFORM_ADMIN')
export class StoresController {
  constructor(private readonly stores: StoresService) {}

  /** 创建 WooCommerce 商店并下发连接参数。 */
  @Post()
  create(@CurrentUser() user: AccessTokenPayload, @Body() dto: CreateStoreDto) {
    return this.stores.create(user.tenantId, dto, user.sub);
  }

  /** 当前租户名下商店列表（脱敏）。 */
  @Get()
  list(@CurrentUser() user: AccessTokenPayload) {
    return this.stores.list(user.tenantId);
  }

  /** 查看单个商店连接参数（明文）。 */
  @Get(':id/credentials')
  credentials(@CurrentUser() user: AccessTokenPayload, @Param('id') id: string) {
    return this.stores.credentials(user.tenantId, id, user.sub);
  }

  /** 重命名。 */
  @Patch(':id')
  rename(@CurrentUser() user: AccessTokenPayload, @Param('id') id: string, @Body() body: { name: string }) {
    return this.stores.rename(user.tenantId, id, body?.name ?? '', user.sub);
  }

  /** 停用/启用。 */
  @Patch(':id/status')
  setStatus(@CurrentUser() user: AccessTokenPayload, @Param('id') id: string, @Body() body: { status: 'ACTIVE' | 'DISCONNECTED' }) {
    return this.stores.setStatus(user.tenantId, id, body?.status ?? 'ACTIVE', user.sub);
  }
}

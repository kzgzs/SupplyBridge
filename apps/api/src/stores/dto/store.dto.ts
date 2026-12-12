// SupplyBridge (c) 2026 www.djkz.top | 开发者: 微信 XTZDDJ / QQ 248197309 / admin@djkz.top
import { IsOptional, IsString, MaxLength, MinLength } from 'class-validator';

export class CreateStoreDto {
  /** 商店展示名称（例如「主站 WooCommerce」）。 */
  @IsString()
  @MinLength(2)
  @MaxLength(80)
  name!: string;

  /** 平台，仅支持 WOOCOMMERCE（WP 插件）。 */
  @IsOptional()
  @IsString()
  platform?: string;
}

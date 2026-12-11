// SupplyBridge (c) 2026 www.djkz.top | 开发者: 微信 XTZDDJ / QQ 248197309 / admin@djkz.top
import { IsNotEmpty, IsOptional, IsString, IsUrl } from 'class-validator';

export class CollectProductDto {
  @IsString()
  @IsNotEmpty()
  @IsUrl({ require_protocol: true }, { message: '请提供合法的商品链接' })
  url!: string;
}

export class PublishCollectedProductDto {
  @IsString()
  @IsNotEmpty()
  storeId!: string;
}

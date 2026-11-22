// SupplyBridge (c) 2026 www.djkz.top | 开发者: 微信 XTZDDJ / QQ 248197309 / admin@djkz.top
import { IsString } from 'class-validator';

export class StartAlibabaPurchaseDto {
  @IsString()
  previewId!: string;
}

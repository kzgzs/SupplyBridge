// SupplyBridge (c) 2026 www.djkz.top | 开发者: 微信 XTZDDJ / QQ 248197309 / admin@djkz.top
import { IsOptional, IsString, MaxLength, MinLength } from 'class-validator';

export class RejectDto {
  @IsOptional()
  @IsString()
  @MaxLength(300)
  reason?: string;
}

export class ShipmentDto {
  @IsString()
  @MinLength(1)
  @MaxLength(80)
  carrier!: string;

  @IsString()
  @MinLength(3)
  @MaxLength(120)
  trackingNumber!: string;

  @IsOptional()
  payload?: Record<string, unknown>;
}

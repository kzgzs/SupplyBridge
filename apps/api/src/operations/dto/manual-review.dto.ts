// SupplyBridge (c) 2026 www.djkz.top | 开发者: 微信 XTZDDJ / QQ 248197309 / admin@djkz.top
import { IsEnum, IsOptional, IsString, MaxLength, MinLength } from 'class-validator';

export class ManualReviewConclusionDto {
  @IsEnum(['RECEIVED', 'ACCEPTED', 'REJECTED', 'CANCELLED', 'NOT_FOUND', 'AMBIGUOUS'])
  result!: 'RECEIVED' | 'ACCEPTED' | 'REJECTED' | 'CANCELLED' | 'NOT_FOUND' | 'AMBIGUOUS';

  @IsString()
  @MinLength(2)
  @MaxLength(500)
  reason!: string;

  @IsOptional()
  @IsString()
  @MaxLength(1000)
  note?: string;

  @IsOptional()
  @IsString()
  @MaxLength(120)
  supplierOrderNumber?: string;
}

// SupplyBridge (c) 2026 www.djkz.top | 开发者: 微信 XTZDDJ / QQ 248197309 / admin@djkz.top
import { IsBoolean, IsEnum, IsOptional, IsString, MaxLength, MinLength } from 'class-validator';

export class IssueQueryDto {
  @IsOptional()
  @IsString()
  status?: string;

  @IsOptional()
  @IsString()
  type?: string;

  @IsOptional()
  @IsString()
  severity?: string;
}

export class IssueActionDto {
  @IsOptional()
  @IsString()
  @MaxLength(500)
  note?: string;
}

export class ManualVerificationDto {
  @IsEnum(['RECEIVED', 'ACCEPTED', 'REJECTED', 'CANCELLED', 'NOT_FOUND'])
  result!: 'RECEIVED' | 'ACCEPTED' | 'REJECTED' | 'CANCELLED' | 'NOT_FOUND';

  @IsString()
  @MinLength(2)
  @MaxLength(500)
  evidence!: string;

  @IsOptional()
  @IsString()
  @MaxLength(120)
  supplierOrderNumber?: string;
}

export class ResubmitPurchaseDto {
  @IsString()
  @MinLength(2)
  @MaxLength(500)
  reason!: string;

  @IsOptional()
  @IsBoolean()
  acknowledgeRisk?: boolean;
}

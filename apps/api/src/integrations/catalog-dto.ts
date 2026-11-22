// SupplyBridge (c) 2026 www.djkz.top | 开发者: 微信 XTZDDJ / QQ 248197309 / admin@djkz.top
import { IsBoolean, IsNumber, IsObject, IsOptional, IsString, Min } from 'class-validator';

export class QueryAlibabaOfferDto {
  @IsString()
  offerId!: string;
}

export class ImportAlibabaOfferDto {
  @IsString()
  supplierId!: string;

  @IsString()
  offerId!: string;
}

export class UpsertAlibabaSpecMappingDto {
  @IsString()
  skuId!: string;

  @IsString()
  supplierProductId!: string;

  @IsString()
  externalSpecId!: string;

  @IsOptional()
  @IsString()
  externalSkuId?: string;

  @IsOptional()
  @IsObject()
  externalSkuAttributes?: Record<string, string | null>;

  @IsOptional()
  @IsNumber()
  @Min(0)
  priority?: number;

  @IsOptional()
  @IsBoolean()
  isBackup?: boolean;

  @IsOptional()
  @IsBoolean()
  isEnabled?: boolean;

  @IsOptional()
  @IsNumber()
  @Min(0)
  safetyStock?: number;

  @IsOptional()
  @IsNumber()
  @Min(0)
  maxPurchasePrice?: number;

  @IsOptional()
  @IsNumber()
  @Min(0)
  minMarginRate?: number;
}

export class UpdateAlibabaSpecMappingDto {
  @IsOptional()
  @IsString()
  externalSpecId?: string;

  @IsOptional()
  @IsString()
  externalSkuId?: string;

  @IsOptional()
  @IsObject()
  externalSkuAttributes?: Record<string, string | null>;

  @IsOptional()
  @IsNumber()
  @Min(0)
  priority?: number;

  @IsOptional()
  @IsBoolean()
  isBackup?: boolean;

  @IsOptional()
  @IsBoolean()
  isEnabled?: boolean;

  @IsOptional()
  @IsNumber()
  @Min(0)
  safetyStock?: number;

  @IsOptional()
  @IsNumber()
  @Min(0)
  maxPurchasePrice?: number;

  @IsOptional()
  @IsNumber()
  @Min(0)
  minMarginRate?: number;
}

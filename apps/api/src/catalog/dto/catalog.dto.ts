// SupplyBridge (c) 2026 www.djkz.top | 开发者: 微信 XTZDDJ / QQ 248197309 / admin@djkz.top
import { Type } from 'class-transformer';
import {
  IsArray,
  IsBoolean,
  IsInt,
  IsNumber,
  IsOptional,
  IsString,
  Min,
} from 'class-validator';

export class UpdateSupplierProductDto {
  @IsOptional()
  @IsNumber()
  @Min(0)
  costPrice?: number;

  @IsOptional()
  @IsBoolean()
  isActive?: boolean;

  @IsOptional()
  @IsString()
  title?: string;
}

export class UpsertMappingDto {
  @IsString()
  skuId!: string;

  @IsString()
  supplierProductId!: string;

  @IsOptional()
  @IsInt()
  @Min(0)
  priority?: number;

  @IsOptional()
  @IsBoolean()
  isBackup?: boolean;

  @IsOptional()
  @IsBoolean()
  isEnabled?: boolean;

  @IsOptional()
  @IsInt()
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

export class UpdateMappingDto {
  @IsOptional()
  @IsInt()
  @Min(0)
  priority?: number;

  @IsOptional()
  @IsBoolean()
  isBackup?: boolean;

  @IsOptional()
  @IsBoolean()
  isEnabled?: boolean;

  @IsOptional()
  @IsInt()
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

export class SyncInventoryDto {
  @IsArray()
  @IsString({ each: true })
  supplierProductIds!: string[];
}

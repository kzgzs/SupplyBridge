// SupplyBridge (c) 2026 www.djkz.top | 开发者: 微信 XTZDDJ / QQ 248197309 / admin@djkz.top
import { Type } from 'class-transformer';
import {
  IsArray,
  IsEnum,
  IsInt,
  IsNumber,
  IsOptional,
  IsString,
  Min,
  ValidateNested,
} from 'class-validator';
import { AfterSalesResponsibility, AfterSalesType } from '@prisma/client';

export class CreateAfterSalesItemDto {
  @IsString()
  orderItemId!: string;

  @IsInt()
  @Min(1)
  quantity!: number;

  @IsOptional()
  @IsNumber()
  @Min(0)
  refundAmount?: number;

  @IsOptional()
  @IsEnum(AfterSalesResponsibility)
  responsibility?: AfterSalesResponsibility;

  @IsOptional()
  @IsString()
  note?: string;
}

export class CreateAfterSalesDto {
  @IsString()
  orderId!: string;

  @IsEnum(AfterSalesType)
  type!: AfterSalesType;

  @IsString()
  reason!: string;

  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => CreateAfterSalesItemDto)
  items!: CreateAfterSalesItemDto[];
}

export class ReviewAfterSalesDto {
  @IsEnum(['APPROVE', 'REJECT'])
  decision!: 'APPROVE' | 'REJECT';

  @IsOptional()
  @IsString()
  note?: string;
}

export class AfterSalesShipmentDto {
  @IsOptional()
  @IsString()
  afterSalesItemId?: string;

  @IsString()
  carrier!: string;

  @IsString()
  trackingNumber!: string;
}



export class SupplierAfterSalesResultDto {
  @IsEnum(['ACCEPT_RESPONSIBILITY', 'REJECT_RESPONSIBILITY', 'PROCESSED', 'REQUIRES_MERCHANT'])
  outcome!: 'ACCEPT_RESPONSIBILITY' | 'REJECT_RESPONSIBILITY' | 'PROCESSED' | 'REQUIRES_MERCHANT';

  @IsOptional()
  @IsString()
  note?: string;
}

// SupplyBridge (c) 2026 www.djkz.top | 开发者: 微信 XTZDDJ / QQ 248197309 / admin@djkz.top
import { Type } from 'class-transformer';
import {
  IsEnum,
  IsInt,
  IsNotEmptyObject,
  IsNumberString,
  IsOptional,
  IsString,
  Min,
  ValidateNested,
} from 'class-validator';

export enum AlibabaPurchaseModeDto {
  GENERAL = 'GENERAL',
  FENXIAO = 'FENXIAO',
}

export class AlibabaPreviewAddressDto {
  @IsString()
  receiverName!: string;

  @IsString()
  phone!: string;

  @IsOptional()
  @IsString()
  countryCode?: string;

  @IsOptional()
  @IsString()
  provinceCode?: string;

  @IsString()
  provinceName!: string;

  @IsOptional()
  @IsString()
  cityCode?: string;

  @IsString()
  cityName!: string;

  @IsOptional()
  @IsString()
  districtCode?: string;

  @IsString()
  districtName!: string;

  @IsString()
  detailAddress!: string;

  @IsOptional()
  @IsString()
  postcode?: string;
}

export class CreateAlibabaOrderPreviewDto {
  @IsString()
  supplierId!: string;

  @IsString()
  productMappingId!: string;

  @IsOptional()
  @IsString()
  purchaseOrderId?: string;

  @IsEnum(AlibabaPurchaseModeDto)
  mode!: AlibabaPurchaseModeDto;

  @IsInt()
  @Min(1)
  quantity!: number;

  @IsNumberString()
  saleUnitPrice!: string;

  @IsNotEmptyObject()
  @ValidateNested()
  @Type(() => AlibabaPreviewAddressDto)
  address!: AlibabaPreviewAddressDto;
}

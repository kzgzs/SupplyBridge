// SupplyBridge (c) 2026 www.djkz.top | 开发者: 微信 XTZDDJ / QQ 248197309 / admin@djkz.top
import {
  IsArray,
  IsIn,
  IsNotEmpty,
  IsNumber,
  IsOptional,
  IsString,
  IsUrl,
  ValidateNested,
} from 'class-validator';
import { Type } from 'class-transformer';

export class CollectProductDto {
  @IsString()
  @IsNotEmpty()
  @IsUrl({ require_protocol: true }, { message: '请提供合法的商品链接' })
  url!: string;
}

export class ImportSkuDto {
  @IsString()
  @IsNotEmpty()
  name!: string;

  @IsOptional()
  @IsString()
  imageUrl?: string;

  @IsString()
  @IsNotEmpty()
  sourcePrice!: string;

  @IsOptional()
  @IsNumber()
  stock?: number;

  /** 多规格属性键值对，如 [{name:'颜色',value:'红'},{name:'尺码',value:'M'}] */
  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => ImportSkuAttributeDto)
  attributes?: ImportSkuAttributeDto[];
}

export class ImportSkuAttributeDto {
  @IsString()
  @IsNotEmpty()
  name!: string;

  @IsString()
  @IsNotEmpty()
  value!: string;
}

/** 浏览器插件回传的已解析商品数据（绕过服务器直连风控）。 */
export class ImportCollectedProductDto {
  @IsIn(['TAOBAO', 'TMALL'])
  source!: 'TAOBAO' | 'TMALL';

  @IsString()
  @IsNotEmpty()
  @IsUrl({ require_protocol: true }, { message: '请提供合法的商品链接' })
  sourceUrl!: string;

  @IsOptional()
  @IsString()
  externalId?: string;

  @IsString()
  @IsNotEmpty()
  title!: string;

  @IsOptional()
  @IsString()
  description?: string;

  @IsArray()
  @IsString({ each: true })
  imageUrls!: string[];

  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  detailImages?: string[];

  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => ImportSkuDto)
  skus!: ImportSkuDto[];
}

export class PublishCollectedProductDto {
  @IsString()
  @IsNotEmpty()
  storeId!: string;
}

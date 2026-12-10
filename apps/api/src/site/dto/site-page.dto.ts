// SupplyBridge (c) 2026 www.djkz.top | 开发者: 微信 XTZDDJ / QQ 248197309 / admin@djkz.top
import { IsBoolean, IsInt, IsOptional, IsString, Matches, Max, MaxLength, Min, MinLength } from 'class-validator';

export class CreateSitePageDto {
  @IsString()
  @Matches(/^[a-z0-9][a-z0-9-]{1,39}$/, { message: 'slug 只能用小写字母、数字、中划线，2-40 位' })
  slug!: string;

  @IsString()
  @MinLength(2)
  @MaxLength(80)
  title!: string;

  @IsOptional()
  @IsString()
  @MaxLength(20)
  navLabel?: string;

  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(999)
  navOrder?: number;

  @IsOptional()
  @IsBoolean()
  published?: boolean;

  @IsOptional()
  @IsString()
  @MaxLength(200000)
  contentHtml?: string;
}

export class UpdateSitePageDto {
  @IsOptional()
  @IsString()
  @MinLength(2)
  @MaxLength(80)
  title?: string;

  @IsOptional()
  @IsString()
  @MaxLength(20)
  navLabel?: string;

  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(999)
  navOrder?: number;

  @IsOptional()
  @IsBoolean()
  published?: boolean;

  @IsOptional()
  @IsString()
  @MaxLength(200000)
  contentHtml?: string;
}
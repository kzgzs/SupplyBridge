// SupplyBridge (c) 2026 www.djkz.top | 开发者: 微信 XTZDDJ / QQ 248197309 / admin@djkz.top
import { IsArray, IsBoolean, IsEmail, IsIn, IsInt, IsOptional, IsString, Matches, Max, MaxLength, Min, MinLength, ValidateNested } from 'class-validator';
import { Type } from 'class-transformer';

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

  @IsOptional()
  @IsIn(['CONTENT', 'GUESTBOOK', 'FOOTER', 'PRIVACY_POLICY', 'USER_AGREEMENT'])
  kind?: string;

  @IsOptional()
  @IsEmail()
  guestbookEmail?: string;

  @IsOptional()
  @IsString()
  parentId?: string | null;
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

  @IsOptional()
  @IsIn(['CONTENT', 'GUESTBOOK', 'FOOTER', 'PRIVACY_POLICY', 'USER_AGREEMENT'])
  kind?: string;

  @IsOptional()
  @IsEmail()
  guestbookEmail?: string;

  @IsOptional()
  @IsString()
  parentId?: string | null;
}

export class GuestbookMessageDto {
  @IsString()
  @MinLength(1)
  @MaxLength(40)
  name!: string;

  @IsOptional()
  @IsString()
  @MaxLength(80)
  contact?: string;

  @IsString()
  @MinLength(1)
  @MaxLength(2000)
  content!: string;
}

export class ReorderItemDto {
  @IsString()
  id!: string;

  @IsOptional()
  @IsString()
  parentId?: string | null;

  @IsInt()
  @Min(0)
  @Max(999)
  navOrder!: number;
}

export class ReorderSitePagesDto {
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => ReorderItemDto)
  items!: ReorderItemDto[];
}
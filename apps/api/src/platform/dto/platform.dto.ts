// SupplyBridge (c) 2026 www.djkz.top | 开发者: 微信 XTZDDJ / QQ 248197309 / admin@djkz.top
import { IsBoolean, IsEmail, IsOptional, IsString, MaxLength, MinLength } from 'class-validator';

export class UpdatePlatformSettingsDto {
  @IsOptional()
  @IsBoolean()
  registrationEnabled?: boolean;

  @IsOptional()
  @IsString()
  @MaxLength(120)
  seoTitle?: string;

  @IsOptional()
  @IsString()
  @MaxLength(255)
  seoKeywords?: string;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  seoDescription?: string;
}

export class CreateTenantDto {
  @IsString()
  @MinLength(2)
  @MaxLength(80)
  tenantName!: string;

  @IsEmail()
  adminEmail!: string;

  @IsString()
  @MinLength(10)
  @MaxLength(128)
  adminPassword!: string;

  @IsOptional()
  @IsString()
  @MaxLength(80)
  adminName?: string;
}
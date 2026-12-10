// SupplyBridge (c) 2026 www.djkz.top | 开发者: 微信 XTZDDJ / QQ 248197309 / admin@djkz.top
import { IsBoolean, IsEmail, IsIn, IsInt, IsOptional, IsString, Max, MaxLength, Min, MinLength } from 'class-validator';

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

  // 系统邮箱（平台发件 SMTP）；host 传空串=清除配置回退 .env/离线
  @IsOptional()
  @IsString()
  @MaxLength(255)
  smtpHost?: string;

  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(65535)
  smtpPort?: number;

  @IsOptional()
  @IsString()
  @MaxLength(255)
  smtpUser?: string;

  @IsOptional()
  @IsString()
  @MaxLength(255)
  smtpPass?: string;

  @IsOptional()
  @IsString()
  @MaxLength(255)
  smtpFrom?: string;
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

export class UpdateTenantStatusDto {
  @IsString()
  @IsIn(['ACTIVE', 'SUSPENDED'])
  status!: 'ACTIVE' | 'SUSPENDED';
}

export class UpdateTenantNoteDto {
  @IsString()
  @MaxLength(500)
  note!: string;
}

export class UpdateTenantDto {
  @IsOptional()
  @IsString()
  @MinLength(2)
  @MaxLength(80)
  name?: string;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  adminNote?: string;
}

export class AdjustServicePeriodDto {
  /** 正数=增加天数，负数=减少天数 */
  @IsInt()
  @Min(-3650)
  @Max(3650)
  days!: number;

  /** 无订阅时按此套餐开一个周期（默认 FREE） */
  @IsOptional()
  @IsString()
  @MaxLength(40)
  planCode?: string;
}
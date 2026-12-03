// SupplyBridge (c) 2026 www.djkz.top | 开发者: 微信 XTZDDJ / QQ 248197309 / admin@djkz.top
import {
  IsEmail,
  IsOptional,
  IsString,
  MaxLength,
  MinLength,
} from 'class-validator';

export class RegisterDto {
  @IsEmail()
  email!: string;

  @IsString()
  @MinLength(10)
  @MaxLength(128)
  password!: string;

  @IsOptional()
  @IsString()
  @MaxLength(80)
  name?: string;

  @IsString()
  @MinLength(2)
  @MaxLength(80)
  tenantName!: string;
}

export class LoginDto {
  @IsEmail()
  email!: string;

  @IsString()
  @MinLength(1)
  @MaxLength(128)
  password!: string;

  // 注册关闭时必填（字母数字混合图形验证码）
  @IsOptional()
  @IsString()
  @MaxLength(64)
  captchaId?: string;

  @IsOptional()
  @IsString()
  @MaxLength(8)
  captchaCode?: string;
}

export class UpdateProfileDto {
  @IsOptional()
  @IsString()
  @MaxLength(80)
  name?: string;

  @IsOptional()
  @IsString()
  @MaxLength(80)
  realName?: string;

  @IsOptional()
  @IsString()
  @MaxLength(80)
  wechatId?: string;

  @IsOptional()
  @IsString()
  @MaxLength(120)
  alipayAccount?: string;

  // 手机号仅保存，验证为预留功能
  @IsOptional()
  @IsString()
  @MaxLength(20)
  phone?: string;
}

export class VerifyEmailDto {
  @IsString()
  @MinLength(6)
  @MaxLength(6)
  code!: string;
}

export class SwitchTenantDto {
  @IsString()
  tenantId!: string;
}

export class RefreshDto {
  @IsString()
  @MinLength(32)
  refreshToken!: string;
}

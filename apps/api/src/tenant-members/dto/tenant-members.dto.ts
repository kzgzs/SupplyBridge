// SupplyBridge (c) 2026 www.djkz.top | 开发者: 微信 XTZDDJ / QQ 248197309 / admin@djkz.top
import { IsEnum, IsOptional, IsString, MaxLength } from 'class-validator';
import { TenantRole, UserStatus } from '@prisma/client';

export class CreateMemberDto {
  @IsString()
  @MaxLength(160)
  email!: string;

  @IsOptional()
  @IsString()
  @MaxLength(80)
  name?: string;

  @IsOptional()
  @IsString()
  @MaxLength(128)
  password?: string;

  @IsEnum(TenantRole)
  role!: TenantRole;

  @IsOptional()
  @IsString()
  supplierId?: string;
}

export class UpdateMemberDto {
  @IsOptional()
  @IsEnum(TenantRole)
  role?: TenantRole;

  @IsOptional()
  @IsEnum(UserStatus)
  status?: UserStatus;

  @IsOptional()
  @IsString()
  supplierId?: string;
}

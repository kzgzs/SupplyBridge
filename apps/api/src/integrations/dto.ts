// SupplyBridge (c) 2026 www.djkz.top | 开发者: 微信 XTZDDJ / QQ 248197309 / admin@djkz.top
import { IsBoolean, IsNotEmpty, IsOptional, IsString, IsUUID, MaxLength } from 'class-validator';

export class StartAlibabaOAuthDto {
  @IsOptional()
  @IsString()
  @MaxLength(100)
  label?: string;
}

export class AlibabaOAuthCallbackQuery {
  @IsString()
  @IsNotEmpty()
  code!: string;

  @IsString()
  @IsNotEmpty()
  state!: string;
}

/** 第四十五阶段：租户级账号“跨商店共享”开关，仅 MERCHANT_ADMIN 可修改，审计记录前后值。 */
export class UpdateSharedScopeDto {
  @IsBoolean()
  sharedAcrossStores!: boolean;
}

/** 第四十五阶段：供应商 × 商店级 1688 账号显式绑定。 */
export class UpsertSupplierStoreBindingDto {
  @IsString()
  @IsUUID()
  storeId!: string;

  @IsString()
  @IsUUID()
  integrationAccountId!: string;
}

/** 第四十五阶段：供应商租户级默认 1688 账号；传 null 解除默认绑定。 */
export class SetSupplierDefaultAccountDto {
  @IsOptional()
  @IsString()
  @IsUUID()
  integrationAccountId?: string | null;
}

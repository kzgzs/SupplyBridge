// SupplyBridge (c) 2026 www.djkz.top | 开发者: 微信 XTZDDJ / QQ 248197309 / admin@djkz.top
import { IsBoolean, IsNotEmpty, IsNumberString, IsOptional, IsString, IsUUID, MaxLength } from 'class-validator';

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

/** 商家自己的 1688 应用凭据；只在请求体使用，加密入库且绝不明文回显。 */
export class CreateManualAlibabaAccountDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(100)
  label!: string;

  @IsString()
  @IsNotEmpty()
  @MaxLength(100)
  appKey!: string;

  @IsString()
  @IsNotEmpty()
  @MaxLength(512)
  appSecret!: string;

  @IsString()
  @IsNotEmpty()
  @MaxLength(4096)
  accessToken!: string;

  @IsOptional()
  @IsString()
  @MaxLength(4096)
  refreshToken?: string;

  @IsOptional()
  @IsString()
  @IsUUID()
  storeId?: string;
}

export class TestAlibabaAccountDto {
  @IsString()
  @IsNumberString()
  offerId!: string;
}

/** 真实采购按商店显式开启；开启时必须通过一次真实商品接口验证。 */
export class SetLiveProcurementDto {
  @IsBoolean()
  enabled!: boolean;

  @IsString()
  @IsUUID()
  accountId!: string;

  @IsOptional()
  @IsString()
  @IsNumberString()
  offerId?: string;
}

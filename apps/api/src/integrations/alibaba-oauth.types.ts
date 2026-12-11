// SupplyBridge (c) 2026 www.djkz.top | 开发者: 微信 XTZDDJ / QQ 248197309 / admin@djkz.top
export interface AlibabaTokenSet {
  aliId?: string;
  resourceOwner?: string;
  memberId?: string;
  accessToken: string;
  refreshToken?: string;
  expiresInSeconds: number;
  refreshTokenExpiresAt?: Date;
}

export interface AlibabaOAuthClient {
  buildAuthorizeUrl(input: { state: string }): string;
  exchangeCode(input: { code: string; redirectUri: string }): Promise<AlibabaTokenSet>;
  refresh(input: { refreshToken: string }): Promise<AlibabaTokenSet>;
}

export interface StoredOAuthCredentials {
  appKey: string;
  /** 手动录入账号随密文保存；环境级 OAuth 账号可省略并从服务端环境读取。 */
  appSecret?: string;
  authType?: 'MANUAL' | 'OAUTH';
  label?: string;
  aliId?: string;
  resourceOwner?: string;
  memberId?: string;
  accessToken: string;
  refreshToken?: string;
  refreshTokenExpiresAt?: string;
  obtainedAt: string;
  lastRefreshedAt?: string;
}

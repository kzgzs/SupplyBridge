// SupplyBridge (c) 2026 www.djkz.top | 开发者: 微信 XTZDDJ / QQ 248197309 / admin@djkz.top
import type { TenantRole } from '@prisma/client';

export interface JwtUser {
  sub: string;
  email: string;
  membershipId: string;
  tenantId: string;
  role: TenantRole;
  supplierId: string | null;
}

export interface AccessTokenPayload extends JwtUser {
  jti: string;
  iat?: number;
  exp?: number;
}

export interface RefreshSession extends JwtUser {
  refreshId: string;
}

export interface TokenPair {
  accessToken: string;
  refreshToken: string;
  expiresIn: number;
}

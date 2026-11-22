// SupplyBridge (c) 2026 www.djkz.top | 开发者: 微信 XTZDDJ / QQ 248197309 / admin@djkz.top
import { Injectable, UnauthorizedException } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { createHash, randomUUID } from 'node:crypto';
import { RedisService } from '../redis/redis.service';
import type { JwtUser, RefreshSession, TokenPair } from './auth.types';

const ACCESS_TTL_SECONDS = 15 * 60;
const REFRESH_TTL_SECONDS = 7 * 24 * 60 * 60;

@Injectable()
export class TokenService {
  constructor(
    private readonly jwt: JwtService,
    private readonly redis: RedisService,
  ) {}

  private refreshKey(token: string): string {
    const hash = createHash('sha256').update(token).digest('hex');
    return `auth:refresh:${hash}`;
  }

  async issue(user: JwtUser): Promise<TokenPair> {
    const jti = randomUUID();
    const accessToken = await this.jwt.signAsync(
      { ...user, jti },
      { expiresIn: ACCESS_TTL_SECONDS },
    );
    const refreshToken = randomUUID().replaceAll('-', '') + randomUUID().replaceAll('-', '');
    const refreshId = randomUUID();
    const session: RefreshSession = { ...user, refreshId };
    await this.redis.client.set(
      this.refreshKey(refreshToken),
      JSON.stringify(session),
      'EX',
      REFRESH_TTL_SECONDS,
    );
    return { accessToken, refreshToken, expiresIn: ACCESS_TTL_SECONDS };
  }

  async refresh(token: string): Promise<TokenPair> {
    const key = this.refreshKey(token);
    const raw = await this.redis.client.get(key);
    if (!raw) throw new UnauthorizedException('刷新会话不存在或已退出');
    const session = JSON.parse(raw) as RefreshSession;
    await this.redis.client.del(key);
    return this.issue({
      sub: session.sub,
      email: session.email,
      membershipId: session.membershipId,
      tenantId: session.tenantId,
      role: session.role,
      supplierId: session.supplierId,
    });
  }

  async revokeRefresh(token: string): Promise<void> {
    await this.redis.client.del(this.refreshKey(token));
  }

  async denyAccess(jti: string, exp: number): Promise<void> {
    const ttl = Math.max(1, exp - Math.floor(Date.now() / 1000));
    await this.redis.client.set(`auth:deny:${jti}`, '1', 'EX', ttl);
  }

  async isAccessDenied(jti: string): Promise<boolean> {
    return Boolean(await this.redis.client.exists(`auth:deny:${jti}`));
  }
}

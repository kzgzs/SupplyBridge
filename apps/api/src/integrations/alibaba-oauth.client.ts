// SupplyBridge (c) 2026 www.djkz.top | 开发者: 微信 XTZDDJ / QQ 248197309 / admin@djkz.top
import { Injectable } from '@nestjs/common';
import type { AlibabaOAuthClient, AlibabaTokenSet } from './alibaba-oauth.types';

export class AlibabaOAuthProtocolError extends Error {
  constructor(
    message: string,
    readonly retryable = false,
    readonly invalidGrant = false,
  ) {
    super(message);
    this.name = 'AlibabaOAuthProtocolError';
  }
}

function parseRefreshTokenTimeout(value: unknown): Date | undefined {
  if (typeof value !== 'string' || !/^\d{14}[+-]\d{4}$/.test(value)) return undefined;
  const match = value.match(/^(\d{4})(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})([+-]\d{4})$/);
  if (!match) return undefined;
  const [, year, month, day, hour, minute, second, offset] = match;
  return new Date(`${year}-${month}-${day}T${hour}:${minute}:${second}${offset.slice(0, 3)}:${offset.slice(3)}`);
}

function normalize(data: Record<string, unknown>): AlibabaTokenSet {
  const accessToken = data.access_token;
  if (typeof accessToken !== 'string' || !accessToken) {
    throw new AlibabaOAuthProtocolError('1688 OAuth 返回中缺少 access_token');
  }
  const expiresIn = Number(data.expires_in ?? 36000);
  if (!Number.isFinite(expiresIn) || expiresIn <= 0) {
    throw new AlibabaOAuthProtocolError('1688 OAuth 返回的 expires_in 无效');
  }
  return {
    aliId: typeof data.aliId === 'string' ? data.aliId : undefined,
    resourceOwner: typeof data.resource_owner === 'string' ? data.resource_owner : undefined,
    memberId: typeof data.memberId === 'string' ? data.memberId : undefined,
    accessToken,
    refreshToken: typeof data.refresh_token === 'string' ? data.refresh_token : undefined,
    expiresInSeconds: expiresIn,
    refreshTokenExpiresAt: parseRefreshTokenTimeout(data.refresh_token_timeout),
  };
}

@Injectable()
export class Alibaba1688OAuthClient implements AlibabaOAuthClient {
  constructor(
    private readonly appKey: string,
    private readonly appSecret: string,
    private readonly redirectUri: string,
  ) {}

  buildAuthorizeUrl({ state }: { state: string }): string {
    const url = new URL('https://auth.1688.com/oauth/authorize');
    url.searchParams.set('client_id', this.appKey);
    url.searchParams.set('site', '1688');
    url.searchParams.set('redirect_uri', this.redirectUri);
    url.searchParams.set('state', state);
    return url.toString();
  }

  private async post(params: URLSearchParams): Promise<AlibabaTokenSet> {
    let response: Response;
    try {
      response = await fetch(`https://gw.open.1688.com/openapi/http/1/system.oauth2/getToken/${this.appKey}`, {
        method: 'POST',
        headers: { 'content-type': 'application/x-www-form-urlencoded' },
        body: params,
      });
    } catch {
      throw new AlibabaOAuthProtocolError('1688 OAuth 请求网络结果不明确', true);
    }

    let data: Record<string, unknown>;
    try {
      data = await response.json() as Record<string, unknown>;
    } catch {
      throw new AlibabaOAuthProtocolError(`1688 OAuth 返回无法解析，HTTP ${response.status}`, response.status >= 500);
    }
    const error = typeof data.error === 'string' ? data.error : data.error_description;
    if (error) {
      const text = String(error);
      throw new AlibabaOAuthProtocolError(`1688 OAuth 拒绝请求：${text}`, response.status >= 500, /invalid_grant|unauthorized/i.test(text));
    }
    if (!response.ok) throw new AlibabaOAuthProtocolError(`1688 OAuth HTTP ${response.status}`, response.status >= 500);
    return normalize(data);
  }

  exchangeCode({ code, redirectUri }: { code: string; redirectUri: string }): Promise<AlibabaTokenSet> {
    const params = new URLSearchParams({
      grant_type: 'authorization_code',
      need_refresh_token: 'true',
      client_id: this.appKey,
      client_secret: this.appSecret,
      redirect_uri: redirectUri || this.redirectUri,
      code,
    });
    return this.post(params);
  }

  refresh({ refreshToken }: { refreshToken: string }): Promise<AlibabaTokenSet> {
    const params = new URLSearchParams({
      grant_type: 'refresh_token',
      client_id: this.appKey,
      client_secret: this.appSecret,
      refresh_token: refreshToken,
    });
    return this.post(params);
  }
}

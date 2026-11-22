// SupplyBridge (c) 2026 www.djkz.top | 开发者: 微信 XTZDDJ / QQ 248197309 / admin@djkz.top
// REBUILT (Route B) — 依据 config/runtime-config.ts（镜像原件）。原文件事故清零。CORS/trust proxy 解析单元测试。
import { describe, expect, it } from 'vitest';
import { parseCorsOrigins, parseTrustProxy, getRuntimeConfig, buildCorsOriginDelegate } from '../src/config/runtime-config';

describe('运行期配置解析', () => {
  it('parseCorsOrigins 去空白过滤空项', () => {
    expect(parseCorsOrigins(undefined)).toEqual([]);
    expect(parseCorsOrigins(' https://a.com , ,https://b.com ')).toEqual(['https://a.com', 'https://b.com']);
  });

  it('parseTrustProxy 默认 false，绝不返回 true', () => {
    expect(parseTrustProxy(undefined)).toBe(false);
    expect(parseTrustProxy('')).toBe(false);
    expect(parseTrustProxy('false')).toBe(false);
    expect(parseTrustProxy('0')).toBe(false);
  });

  it('parseTrustProxy 整数跳数 1-10', () => {
    expect(parseTrustProxy('1')).toBe(1);
    expect(parseTrustProxy('10')).toBe(10);
    expect(() => parseTrustProxy('0')).not.toThrow();
    expect(() => parseTrustProxy('11')).toThrow(/1 到 10/);
  });

  it('parseTrustProxy 接受 IP/CIDR，拒绝任意字符串', () => {
    expect(parseTrustProxy('10.0.0.1,192.168.0.0/16')).toEqual(['10.0.0.1', '192.168.0.0/16']);
    expect(() => parseTrustProxy('evil.example.com')).toThrow(/非法可信代理/);
  });

  it('getRuntimeConfig 默认开发环境', () => {
    const cfg = getRuntimeConfig({});
    expect(cfg.isProduction).toBe(false);
    expect(cfg.trustProxy).toBe(false);
  });

  it('CORS 判定：无 Origin 放行；生产仅精确白名单', () => {
    const prod = getRuntimeConfig({ NODE_ENV: 'production', CORS_ORIGINS: 'https://app.example.com' });
    const delegate = buildCorsOriginDelegate(prod);
    const call = (origin?: string) => new Promise<boolean | undefined>((res) => delegate(origin, (_e, allow) => res(allow)));
    return Promise.all([
      call(undefined).then((a) => expect(a).toBe(true)),
      call('https://app.example.com').then((a) => expect(a).toBe(true)),
      call('https://evil.com').then((a) => expect(a).toBe(false)),
    ]);
  });

  it('开发环境宽松放行任意 Origin', async () => {
    const dev = getRuntimeConfig({ NODE_ENV: 'development' });
    const delegate = buildCorsOriginDelegate(dev);
    const allow = await new Promise<boolean | undefined>((res) => delegate('https://anything.com', (_e, a) => res(a)));
    expect(allow).toBe(true);
  });
});

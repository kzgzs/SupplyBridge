// SupplyBridge (c) 2026 www.djkz.top | 开发者: 微信 XTZDDJ / QQ 248197309 / admin@djkz.top
// REBUILT (Route B) — 依据 config/env.validation.ts（镜像原件）。原文件事故清零。生产环境配置校验单元测试。
import { describe, expect, it } from 'vitest';
import { validateProductionEnv, isValidOAuthCredentialsKey, PRODUCTION_REQUIRED_VARS } from '../src/config/env.validation';

const validKey = Buffer.alloc(32, 7).toString('base64');
const good = {
  NODE_ENV: 'production',
  JWT_SECRET: 'a_very_long_production_jwt_secret_value_32+',
  DATABASE_URL: 'postgresql://u:p@db:5432/sb?schema=public',
  REDIS_URL: 'redis://:p@redis:6379',
  OAUTH_CREDENTIALS_KEY: validKey,
  CORS_ORIGINS: 'https://app.example.com',
};

describe('生产环境配置校验', () => {
  it('非生产环境直接放行', () => {
    expect(() => validateProductionEnv({ NODE_ENV: 'development' })).not.toThrow();
    expect(() => validateProductionEnv({ NODE_ENV: 'test' })).not.toThrow();
  });

  it('合法生产配置通过', () => {
    expect(() => validateProductionEnv(good)).not.toThrow();
  });

  it('必需变量缺失聚合报错且不含变量值', () => {
    let msg = '';
    try { validateProductionEnv({ NODE_ENV: 'production' }); } catch (e: any) { msg = e.message; }
    for (const name of PRODUCTION_REQUIRED_VARS) expect(msg).toContain(name);
    expect(msg).not.toContain(good.JWT_SECRET);
  });

  it('拒绝开发默认 JWT_SECRET 与占位串', () => {
    expect(() => validateProductionEnv({ ...good, JWT_SECRET: 'local_development_jwt_secret_change_me' })).toThrow(/JWT_SECRET/);
    expect(() => validateProductionEnv({ ...good, JWT_SECRET: 'replace_with_a_long_random_secret_at_least_32_chars' })).toThrow(/JWT_SECRET/);
    expect(() => validateProductionEnv({ ...good, JWT_SECRET: 'short' })).toThrow(/32/);
  });

  it('DATABASE_URL/REDIS_URL 协议校验', () => {
    expect(() => validateProductionEnv({ ...good, DATABASE_URL: 'mysql://u:p@db/sb' })).toThrow(/DATABASE_URL/);
    expect(() => validateProductionEnv({ ...good, REDIS_URL: 'http://redis' })).toThrow(/REDIS_URL/);
  });

  it('OAUTH_CREDENTIALS_KEY 必须 32 字节 Base64 或 64 位 hex', () => {
    expect(isValidOAuthCredentialsKey(validKey)).toBe(true);
    expect(isValidOAuthCredentialsKey('a'.repeat(64))).toBe(true);
    expect(isValidOAuthCredentialsKey('tooshort')).toBe(false);
    expect(() => validateProductionEnv({ ...good, OAUTH_CREDENTIALS_KEY: 'bad' })).toThrow(/OAUTH_CREDENTIALS_KEY/);
  });

  it('CORS_ORIGINS 拒绝通配符与非法 Origin', () => {
    expect(() => validateProductionEnv({ ...good, CORS_ORIGINS: '*' })).toThrow(/通配符/);
    expect(() => validateProductionEnv({ ...good, CORS_ORIGINS: 'https://a.com,not-a-url' })).toThrow(/CORS_ORIGINS/);
    expect(() => validateProductionEnv({ ...good, CORS_ORIGINS: 'https://a.com, https://b.com' })).not.toThrow();
  });
});

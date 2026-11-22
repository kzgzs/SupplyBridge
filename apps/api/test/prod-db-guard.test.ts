// SupplyBridge (c) 2026 www.djkz.top | 开发者: 微信 XTZDDJ / QQ 248197309 / admin@djkz.top
// REBUILT (Route B) — 依据 scripts/deployment/guard-prod-db.mjs（重建件）与根 package.json db 脚本约定。
// 原文件事故清零。通过子进程验证生产数据库护栏放行/拒绝逻辑。
import { describe, expect, it } from 'vitest';
import { execFileSync } from 'node:child_process';
import { resolve } from 'node:path';

const script = resolve(__dirname, '../../../scripts/deployment/guard-prod-db.mjs');
function run(env: Record<string, string>, cmd = 'db:migrate'): number {
  try {
    execFileSync(process.execPath, [script, cmd], { env: { ...process.env, ...env }, stdio: 'pipe' });
    return 0;
  } catch (e: any) {
    return e.status ?? 1;
  }
}

describe('生产数据库护栏 guard-prod-db', () => {
  it('本地回环库放行', () => {
    expect(run({ NODE_ENV: 'development', DATABASE_URL: 'postgresql://u:p@localhost:5432/sb' })).toBe(0);
    expect(run({ NODE_ENV: 'development', DATABASE_URL: 'postgresql://u:p@127.0.0.1:5432/sb' })).toBe(0);
  });

  it('NODE_ENV=production 拒绝', () => {
    expect(run({ NODE_ENV: 'production', DATABASE_URL: 'postgresql://u:p@localhost:5432/sb' })).toBe(1);
  });

  it('远程主机拒绝', () => {
    expect(run({ NODE_ENV: 'development', DATABASE_URL: 'postgresql://u:p@db.prod.example.com:5432/sb' })).toBe(1);
  });

  it('DATABASE_URL 缺失拒绝', () => {
    expect(run({ NODE_ENV: 'development', DATABASE_URL: '' })).toBe(1);
  });

  it('SUPPLYBRIDGE_ENV=staging 拒绝', () => {
    expect(run({ NODE_ENV: 'development', SUPPLYBRIDGE_ENV: 'staging', DATABASE_URL: 'postgresql://u:p@localhost:5432/sb' })).toBe(1);
  });

  it('显式豁免开关放行', () => {
    expect(run({ NODE_ENV: 'production', DATABASE_URL: 'postgresql://u:p@remote:5432/sb', SUPPLYBRIDGE_ALLOW_PROD_DB_OPS: 'I_UNDERSTAND_THE_RISK' })).toBe(0);
  });
});

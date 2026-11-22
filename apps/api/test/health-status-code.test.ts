// SupplyBridge (c) 2026 www.djkz.top | 开发者: 微信 XTZDDJ / QQ 248197309 / admin@djkz.top
// REBUILT (Route B) — 依据 health/health.service.ts（镜像原件）。原文件事故清零。健康探针状态码与脱敏单元测试。
import { describe, expect, it, vi } from 'vitest';
import { HealthService } from '../src/health/health.service';

function makeService(dbOk: boolean, redisOk: boolean) {
  const prisma = { $queryRaw: vi.fn(() => (dbOk ? Promise.resolve([{ '?column?': 1 }]) : Promise.reject(new Error('connect ECONNREFUSED 10.0.0.5:5432')))) };
  const redis = { ping: vi.fn(() => (redisOk ? Promise.resolve('PONG') : Promise.reject(new Error('redis secret-host:6379')))) };
  return new HealthService(prisma as any, redis as any);
}

describe('健康探针', () => {
  it('全部依赖正常返回 ok', async () => {
    const r = await makeService(true, true).check();
    expect(r.status).toBe('ok');
    expect(r.service).toBe('supplybridge-api');
    expect(r.checks.database.status).toBe('ok');
    expect(r.checks.redis.status).toBe('ok');
    expect(r.checks.queue.status).toBe('ok');
    expect(typeof r.uptime).toBe('number');
  });

  it('数据库宕机返回 degraded 且错误脱敏', async () => {
    const r = await makeService(false, true).check();
    expect(r.status).toBe('degraded');
    expect(r.checks.database.status).toBe('down');
    expect(r.checks.database.error).toBe('dependency unavailable');
    expect(JSON.stringify(r)).not.toContain('10.0.0.5');
  });

  it('Redis 宕机时 redis 与 queue 均 down', async () => {
    const r = await makeService(true, false).check();
    expect(r.status).toBe('degraded');
    expect(r.checks.redis.status).toBe('down');
    expect(r.checks.queue.status).toBe('down');
    expect(JSON.stringify(r)).not.toContain('secret-host');
  });
});

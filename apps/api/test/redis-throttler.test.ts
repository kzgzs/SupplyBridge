// SupplyBridge (c) 2026 www.djkz.top | 开发者: 微信 XTZDDJ / QQ 248197309 / admin@djkz.top
// REBUILT (Route B) — 依据 throttle/redis-throttler.storage.ts（镜像原件）。原文件事故清零。限流存储 fail-closed 单元测试。
import { describe, expect, it, vi } from 'vitest';
import { RedisThrottlerStorage } from '../src/throttle/redis-throttler.storage';
import { ThrottlerStorageUnavailableException } from '../src/throttle/throttler-storage-unavailable.exception';

function makeStorage(exec: () => Promise<any>) {
  const chain = { incr: vi.fn(() => chain), pexpire: vi.fn(() => chain), pttl: vi.fn(() => chain), exec };
  const client = { multi: vi.fn(() => chain) };
  return new RedisThrottlerStorage({ client } as any);
}

describe('Redis 限流存储（fail-closed）', () => {
  it('计数未超限不阻塞', async () => {
    const s = makeStorage(async () => [[null, 1], [null, 1], [null, 5000]]);
    const r = await s.increment('k', 60000, 5, 0, 'default');
    expect(r.totalHits).toBe(1);
    expect(r.isBlocked).toBe(false);
    expect(r.timeToExpire).toBe(5000);
  });

  it('计数超限阻塞并返回 blockDuration', async () => {
    const s = makeStorage(async () => [[null, 6], [null, 1], [null, 5000]]);
    const r = await s.increment('k', 60000, 5, 30000, 'default');
    expect(r.totalHits).toBe(6);
    expect(r.isBlocked).toBe(true);
    expect(r.timeToBlockExpire).toBe(30000);
  });

  it('Redis 命令报错抛 ThrottlerStorageUnavailableException（绝不放行）', async () => {
    const s = makeStorage(async () => { throw new Error('ECONNREFUSED secret-host'); });
    await expect(s.increment('k', 60000, 5, 0, 'default')).rejects.toBeInstanceOf(ThrottlerStorageUnavailableException);
  });

  it('已是 ThrottlerStorageUnavailableException 时原样抛出', async () => {
    const s = makeStorage(async () => { throw new ThrottlerStorageUnavailableException('timeout'); });
    await expect(s.increment('k', 60000, 5, 0, 'default')).rejects.toBeInstanceOf(ThrottlerStorageUnavailableException);
  });
});

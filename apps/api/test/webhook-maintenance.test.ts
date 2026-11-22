// SupplyBridge (c) 2026 www.djkz.top | 开发者: 微信 XTZDDJ / QQ 248197309 / admin@djkz.top
// REBUILT (Route B) — 依据 webhooks/webhook-maintenance.service.ts（镜像原件，第50阶段）。原文件事故清零。
// 验证清理任务异常隔离与常量契约（不依赖 BullMQ 运行时）。
import { describe, expect, it, vi } from 'vitest';
import {
  WebhookMaintenanceService, MAINTENANCE_QUEUE_NAME, CLEANUP_JOB_NAME, CLEANUP_INTERVAL_MS,
} from '../src/webhooks/webhook-maintenance.service';
import { DEFAULT_NONCE_CLEANUP_BATCH_SIZE } from '../src/webhooks/webhook-nonce.service';

function makeService(cleanup: (now: Date, batch: number) => Promise<number>) {
  const redis = { client: {} };
  const nonces = { cleanupExpired: vi.fn(cleanup) };
  return new WebhookMaintenanceService(redis as any, nonces as any);
}

describe('Webhook Nonce 维护任务', () => {
  it('常量契约：队列名/任务名/5分钟周期', () => {
    expect(MAINTENANCE_QUEUE_NAME).toBe('supplybridge-webhook-maintenance');
    expect(CLEANUP_JOB_NAME).toBe('cleanup-webhook-nonces');
    expect(CLEANUP_INTERVAL_MS).toBe(300000);
    expect(DEFAULT_NONCE_CLEANUP_BATCH_SIZE).toBe(500);
  });

  it('正常清理返回删除数量', async () => {
    const svc = makeService(async () => 42);
    expect(await svc.runCleanupTick(new Date())).toBe(42);
  });

  it('清理异常被隔离返回 0，不抛出', async () => {
    const svc = makeService(async () => { throw new Error('db down'); });
    await expect(svc.runCleanupTick(new Date())).resolves.toBe(0);
  });

  it('清理传入批量上限', async () => {
    const cleanup = vi.fn(async () => 0);
    const svc = makeService(cleanup);
    const now = new Date();
    await svc.runCleanupTick(now);
    expect(cleanup).toHaveBeenCalledWith(now, DEFAULT_NONCE_CLEANUP_BATCH_SIZE);
  });
});

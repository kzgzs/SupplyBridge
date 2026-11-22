// SupplyBridge (c) 2026 www.djkz.top | 开发者: 微信 XTZDDJ / QQ 248197309 / admin@djkz.top
// REBUILT (Route B) — 依据 queues/outbox.processor.ts 租约/续租/fencing/退避可靠性机制（镜像原件，可靠性修复阶段）。原文件事故清零。
// 实库验证：原子领取/活跃租约互斥/过期重领/续租延长/旧版本续租失败/续租守卫结果/租约被夺抛错/旧 Worker 完成阻止/退避回 PENDING/指数退避上限。
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { PrismaClient } from '@prisma/client';
import { randomBytes } from 'node:crypto';

vi.hoisted(() => { process.env.OUTBOX_LEASE_RENEW_INTERVAL_MS = '30'; });
const { OutboxProcessor, LeaseLostError } = await import('../src/queues/outbox.processor');

const prisma = new PrismaClient();
const suffix = `${Date.now()}-${randomBytes(2).toString('hex')}`;
const ids: Record<string, string> = {};
const noop = { markSubmittedForPurchaseOrder: async () => {}, confirmForPurchaseOrder: async () => {}, releaseForPurchaseOrder: async () => {} };
const states = { assertPurchaseOrderTransition: () => {}, assertOrderTransition: () => {}, deriveOrderStatus: () => null };
const processor = new OutboxProcessor(prisma as never, {} as never, {} as never, states as never, noop as never, {} as never, {} as never, {} as never);
const delay = (ms: number) => new Promise((r) => setTimeout(r, ms));
const priv = processor as unknown as {
  completeCurrent: (t: unknown) => Promise<unknown>;
  scheduleRetryCurrent: (t: unknown, e: string) => Promise<boolean>;
  backoff: (n: number) => Date;
};

async function makeTask() {
  return prisma.outboxTask.create({ data: { tenantId: ids.tenantId, topic: 'inventory.sync', idempotencyKey: `k-${randomBytes(4).toString('hex')}`, payload: {}, status: 'ENQUEUED', leaseExpiresAt: null } });
}

beforeAll(async () => {
  const tenant = await prisma.tenant.create({ data: { name: `Rel-${suffix}`, status: 'ACTIVE' } });
  ids.tenantId = tenant.id;
});
afterAll(async () => {
  await prisma.outboxTask.deleteMany({ where: { tenantId: ids.tenantId } });
  await prisma.tenant.deleteMany({ where: { id: ids.tenantId } });
  await prisma.$disconnect();
});

describe('Outbox 可靠性修复', () => {
  it('原子领取递增版本与尝试次数', async () => {
    const task = await makeTask();
    const acquired = await processor.acquireLease(task.id);
    expect(acquired!.leaseVersion).toBe(1);
    expect(acquired!.attempts).toBe(1);
    expect(acquired!.leaseToken).toBeTruthy();
  });
  it('活跃租约阻止第二个 Worker 领取', async () => {
    const task = await makeTask();
    await processor.acquireLease(task.id);
    expect(await processor.acquireLease(task.id)).toBeNull();
  });
  it('过期租约可被重新领取', async () => {
    const task = await makeTask();
    await processor.acquireLease(task.id);
    await prisma.outboxTask.update({ where: { id: task.id }, data: { leaseExpiresAt: new Date(Date.now() - 1000) } });
    const reacquired = await processor.acquireLease(task.id);
    expect(reacquired!.leaseVersion).toBe(2);
  });
  it('续租延长有效期', async () => {
    const task = await makeTask();
    const acquired = await processor.acquireLease(task.id);
    const before = acquired!.leaseExpiresAt!.getTime();
    await delay(20);
    const ok = await processor.renewLease(acquired!);
    expect(ok).toBe(true);
    expect(acquired!.leaseExpiresAt!.getTime()).toBeGreaterThan(before);
  });
  it('旧版本续租失败', async () => {
    const task = await makeTask();
    const acquired = await processor.acquireLease(task.id);
    await prisma.outboxTask.update({ where: { id: task.id }, data: { leaseVersion: { increment: 1 }, leaseToken: 'stolen' } });
    expect(await processor.renewLease(acquired!)).toBe(false);
  });
  it('续租守卫正常返回操作结果', async () => {
    const task = await makeTask();
    const acquired = await processor.acquireLease(task.id);
    const result = await processor.executeWithLeaseRenewal(acquired!, async () => 'done');
    expect(result).toBe('done');
  });
  it('操作期间租约被夺抛出 LeaseLostError', async () => {
    const task = await makeTask();
    const acquired = await processor.acquireLease(task.id);
    await expect(processor.executeWithLeaseRenewal(acquired!, async () => {
      await prisma.outboxTask.update({ where: { id: task.id }, data: { leaseVersion: { increment: 1 }, leaseToken: 'stolen' } });
      await delay(80);
      return 'x';
    })).rejects.toThrow(LeaseLostError);
  });
  it('旧 Worker 不能完成任务', async () => {
    const task = await makeTask();
    const acquired = await processor.acquireLease(task.id);
    await prisma.outboxTask.update({ where: { id: task.id }, data: { leaseVersion: { increment: 1 }, leaseToken: 'stolen' } });
    await expect(priv.completeCurrent(acquired)).rejects.toThrow();
  });
  it('失败退避回 PENDING 并设置可用时间', async () => {
    const task = await makeTask();
    const acquired = await processor.acquireLease(task.id);
    const ok = await priv.scheduleRetryCurrent(acquired, '临时错误');
    expect(ok).toBe(true);
    const retried = await prisma.outboxTask.findUniqueOrThrow({ where: { id: task.id } });
    expect(retried.status).toBe('PENDING');
    expect(retried.availableAt!.getTime()).toBeGreaterThan(Date.now());
  });
  it('退避指数增长且封顶', async () => {
    const a1 = priv.backoff(1).getTime();
    const a3 = priv.backoff(3).getTime();
    const a9 = priv.backoff(9).getTime();
    expect(a3).toBeGreaterThan(a1);
    expect(a9 - Date.now()).toBeLessThanOrEqual(300_000 + 1000);
  });
});

// SupplyBridge (c) 2026 www.djkz.top | 开发者: 微信 XTZDDJ / QQ 248197309 / admin@djkz.top
// REBUILT (Route B) — 依据 queues/outbox.processor.ts（镜像原件）租约契约。原文件事故清零。
// 直连实库验证 Outbox 租约获取、续租、版本/令牌围栏与过期接管，不启动完整 AppModule。
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PrismaClient } from '@prisma/client';
import { randomBytes } from 'node:crypto';
import { OutboxProcessor, LeaseLostError } from '../src/queues/outbox.processor';

const prisma = new PrismaClient();
const suffix = `${Date.now()}-${randomBytes(2).toString('hex')}`;
let tenantId: string;
// 租约方法仅依赖 prisma，其余连接器依赖以桩注入。
const processor = new OutboxProcessor(
  prisma as never, {} as never, {} as never, {} as never,
  {} as never, {} as never, {} as never, {} as never,
);

async function makeTask(status: 'PENDING' | 'ENQUEUED' = 'ENQUEUED') {
  return prisma.outboxTask.create({
    data: { tenantId, topic: 'supplier.purchase_order.created', idempotencyKey: randomBytes(8).toString('hex'), payload: {}, status },
  });
}

beforeAll(async () => {
  const tenant = await prisma.tenant.create({ data: { name: `OutboxLease-${suffix}`, status: 'ACTIVE' } });
  tenantId = tenant.id;
});

afterAll(async () => {
  await prisma.outboxTask.deleteMany({ where: { tenantId } });
  await prisma.tenant.deleteMany({ where: { id: tenantId } });
  await prisma.$disconnect();
});

describe('Outbox 租约与围栏', () => {
  it('ENQUEUED 无租约任务可被获取，attempts/leaseVersion 递增并签发令牌', async () => {
    const task = await makeTask();
    const leased = await processor.acquireLease(task.id);
    expect(leased).not.toBeNull();
    expect(leased!.attempts).toBe(task.attempts + 1);
    expect(leased!.leaseVersion).toBe(task.leaseVersion + 1);
    expect(leased!.leaseToken).toBeTruthy();
    expect(leased!.leaseExpiresAt!.getTime()).toBeGreaterThan(Date.now());
  });

  it('租约未过期时二次获取被围栏拒绝（返回 null）', async () => {
    const task = await makeTask();
    const first = await processor.acquireLease(task.id);
    expect(first).not.toBeNull();
    const second = await processor.acquireLease(task.id);
    expect(second).toBeNull();
  });

  it('PENDING 任务不可被获取', async () => {
    const task = await makeTask('PENDING');
    expect(await processor.acquireLease(task.id)).toBeNull();
  });

  it('租约过期后可被新 Worker 接管', async () => {
    const task = await makeTask();
    await processor.acquireLease(task.id);
    await prisma.outboxTask.update({ where: { id: task.id }, data: { leaseExpiresAt: new Date(Date.now() - 1000) } });
    const takeover = await processor.acquireLease(task.id);
    expect(takeover).not.toBeNull();
    expect(takeover!.leaseVersion).toBeGreaterThan(1);
  });

  it('正确租约可续租并延长过期时间', async () => {
    const task = await makeTask();
    const leased = await processor.acquireLease(task.id);
    const before = leased!.leaseExpiresAt!.getTime();
    const ok = await processor.renewLease(leased!, 60_000);
    expect(ok).toBe(true);
    expect(leased!.leaseExpiresAt!.getTime()).toBeGreaterThan(before);
  });

  it('陈旧 leaseVersion 续租被拒绝', async () => {
    const task = await makeTask();
    const leased = await processor.acquireLease(task.id);
    const stale = { ...leased!, leaseVersion: leased!.leaseVersion - 1 };
    expect(await processor.renewLease(stale)).toBe(false);
  });

  it('错误 leaseToken 续租被拒绝', async () => {
    const task = await makeTask();
    const leased = await processor.acquireLease(task.id);
    const wrong = { ...leased!, leaseToken: '00000000-0000-0000-0000-000000000000' };
    expect(await processor.renewLease(wrong)).toBe(false);
  });

  it('租约已过期时续租被拒绝', async () => {
    const task = await makeTask();
    const leased = await processor.acquireLease(task.id);
    await prisma.outboxTask.update({ where: { id: task.id }, data: { leaseExpiresAt: new Date(Date.now() - 1000) } });
    expect(await processor.renewLease(leased!)).toBe(false);
  });

  it('executeWithLeaseRenewal 正常返回操作结果', async () => {
    const task = await makeTask();
    const leased = await processor.acquireLease(task.id);
    const result = await processor.executeWithLeaseRenewal(leased!, async () => 42);
    expect(result).toBe(42);
  });

  it('LeaseLostError 标记为可重试', () => {
    const err = new LeaseLostError();
    expect(err.code).toBe('LEASE_LOST');
    expect(err.retryable).toBe(true);
  });
});

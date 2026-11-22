// SupplyBridge (c) 2026 www.djkz.top | 开发者: 微信 XTZDDJ / QQ 248197309 / admin@djkz.top
// REBUILT (Route B) — 依据 queues/outbox.processor.ts 租约围栏（lease_version+lease_token+lease_expires_at）。原文件事故清零。
// 实库验证并发 Worker 租约竞争唯一胜出、陈旧 Worker 续租/写回被围栏拒绝。
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PrismaClient } from '@prisma/client';
import { randomBytes } from 'node:crypto';
import { OutboxProcessor } from '../src/queues/outbox.processor';

const prisma = new PrismaClient();
const suffix = `${Date.now()}-${randomBytes(2).toString('hex')}`;
let tenantId: string;
const newProcessor = () => new OutboxProcessor(
  prisma as never, {} as never, {} as never, {} as never,
  {} as never, {} as never, {} as never, {} as never,
);

async function makeTask() {
  return prisma.outboxTask.create({
    data: { tenantId, topic: 'inventory.sync', idempotencyKey: randomBytes(8).toString('hex'), payload: {}, status: 'ENQUEUED' },
  });
}

beforeAll(async () => {
  tenantId = (await prisma.tenant.create({ data: { name: `OutboxFence-${suffix}`, status: 'ACTIVE' } })).id;
});
afterAll(async () => {
  await prisma.outboxTask.deleteMany({ where: { tenantId } });
  await prisma.tenant.deleteMany({ where: { id: tenantId } });
  await prisma.$disconnect();
});

describe('Outbox 并发围栏', () => {
  it('并发获取同一任务仅一个 Worker 胜出', async () => {
    const task = await makeTask();
    const a = newProcessor();
    const b = newProcessor();
    const [ra, rb] = await Promise.all([a.acquireLease(task.id), b.acquireLease(task.id)]);
    const winners = [ra, rb].filter((r) => r !== null);
    expect(winners.length).toBe(1);
  });

  it('胜出 Worker 续租成功，落败 Worker 陈旧租约续租被拒绝', async () => {
    const task = await makeTask();
    const winner = newProcessor();
    const loser = newProcessor();
    const leased = await winner.acquireLease(task.id);
    expect(leased).not.toBeNull();
    // 落败者持有过期/陈旧版本快照
    const staleSnapshot = { ...leased!, leaseVersion: leased!.leaseVersion - 1 };
    expect(await winner.renewLease(leased!)).toBe(true);
    expect(await loser.renewLease(staleSnapshot)).toBe(false);
  });

  it('租约被新 Worker 接管后，旧 Worker 令牌续租被拒绝', async () => {
    const task = await makeTask();
    const oldWorker = newProcessor();
    const oldLease = await oldWorker.acquireLease(task.id);
    // 强制过期后新 Worker 接管
    await prisma.outboxTask.update({ where: { id: task.id }, data: { leaseExpiresAt: new Date(Date.now() - 1000) } });
    const newWorker = newProcessor();
    const newLease = await newWorker.acquireLease(task.id);
    expect(newLease).not.toBeNull();
    expect(newLease!.leaseToken).not.toBe(oldLease!.leaseToken);
    // 旧 Worker 即便版本号巧合也无法用旧令牌续租
    expect(await oldWorker.renewLease(oldLease!)).toBe(false);
    expect(await newWorker.renewLease(newLease!)).toBe(true);
  });

  it('非 ENQUEUED 状态阻止任何 Worker 获取', async () => {
    const task = await makeTask();
    await prisma.outboxTask.update({ where: { id: task.id }, data: { status: 'COMPLETED' } });
    expect(await newProcessor().acquireLease(task.id)).toBeNull();
  });
});

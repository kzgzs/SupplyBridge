// SupplyBridge (c) 2026 www.djkz.top | 开发者: 微信 XTZDDJ / QQ 248197309 / admin@djkz.top
// REBUILT (Route B) — 依据 queues/outbox-recovery.service.ts（镜像原件）。原文件事故清零。
// 桩 OutboxQueue + 实库验证孤儿任务巡检与恢复决策（失败关闭/终态保护/幂等）。
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PrismaClient } from '@prisma/client';
import { ForbiddenException, NotFoundException } from '@nestjs/common';
import { randomBytes } from 'node:crypto';
import { OutboxRecoveryService } from '../src/queues/outbox-recovery.service';
import type { OutboxJobInspection } from '../src/queues/outbox.queue';

const prisma = new PrismaClient();
const suffix = `${Date.now()}-${randomBytes(2).toString('hex')}`;
let tenantId: string;
const admin = () => ({ tenantId, role: 'TENANT_ADMIN', sub: undefined }) as never;

let jobState: OutboxJobInspection = { state: 'missing' };
const enqueued: string[] = [];
const retried: string[] = [];
const queue = {
  inspectJob: async () => jobState,
  enqueue: async (id: string) => { enqueued.push(id); },
  retryJob: async (job: { id: string }) => { retried.push(job.id); },
} as never;
const service = new OutboxRecoveryService(prisma as never, queue);

async function makeTask(opts: { status?: string; ageMs?: number; topic?: string } = {}) {
  const old = new Date(Date.now() - (opts.ageMs ?? 120_000));
  return prisma.outboxTask.create({
    data: {
      tenantId, topic: opts.topic ?? 'inventory.sync',
      idempotencyKey: randomBytes(8).toString('hex'), payload: {},
      status: (opts.status ?? 'ENQUEUED') as never, enqueuedAt: old, updatedAt: old,
    },
  });
}

beforeAll(async () => {
  tenantId = (await prisma.tenant.create({ data: { name: `OutboxRecovery-${suffix}`, status: 'ACTIVE' } })).id;
});
afterAll(async () => {
  await prisma.auditLog.deleteMany({ where: { tenantId } });
  await prisma.outboxTask.deleteMany({ where: { tenantId } });
  await prisma.tenant.deleteMany({ where: { id: tenantId } });
  await prisma.$disconnect();
});

describe('Outbox 恢复决策', () => {
  it('供应商用户禁止恢复', async () => {
    await expect(service.recover({ tenantId, role: 'SUPPLIER_USER', supplierId: 'x' } as never, 'any')).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('任务不存在抛 NotFound', async () => {
    await expect(service.recover(admin(), randomBytes(16).toString('hex'))).rejects.toBeInstanceOf(NotFoundException);
  });

  it('非 ENQUEUED 任务阻断 NOT_ENQUEUED', async () => {
    const task = await makeTask({ status: 'PENDING' });
    const result = await service.recover(admin(), task.id);
    expect(result.action).toBe('BLOCKED');
    expect(result.reason).toBe('NOT_ENQUEUED');
  });

  it('孤儿缺失任务重新入队 REQUEUED', async () => {
    jobState = { state: 'missing' };
    const task = await makeTask();
    const result = await service.recover(admin(), task.id);
    expect(result.action).toBe('REQUEUED');
    expect(result.reason).toBe('ORPHAN_JOB_MISSING');
    expect(enqueued).toContain(task.id);
  });

  it('活跃任务不动作 NO_OP_JOB_PRESENT', async () => {
    jobState = { state: 'active', dataMatches: true };
    const task = await makeTask();
    const result = await service.recover(admin(), task.id);
    expect(result.action).toBe('NO_OP_JOB_PRESENT');
    expect(result.reason).toBe('JOB_ACTIVE');
  });

  it('已完成任务对账 MARKED_COMPLETED', async () => {
    jobState = { state: 'completed', dataMatches: true };
    const task = await makeTask();
    const result = await service.recover(admin(), task.id);
    expect(result.action).toBe('MARKED_COMPLETED');
    const refreshed = await prisma.outboxTask.findUnique({ where: { id: task.id } });
    expect(refreshed!.status).toBe('COMPLETED');
  });

  it('失败任务重试 JOB_RETRIED', async () => {
    jobState = { state: 'failed', dataMatches: true, job: { id: 'job-x' } as never };
    const task = await makeTask();
    const result = await service.recover(admin(), task.id);
    expect(result.action).toBe('JOB_RETRIED');
    expect(result.reason).toBe('JOB_FAILED');
  });

  it('数据不匹配阻断 JOB_DATA_MISMATCH', async () => {
    jobState = { state: 'missing', dataMatches: false };
    const task = await makeTask();
    const result = await service.recover(admin(), task.id);
    expect(result.action).toBe('BLOCKED');
    expect(result.reason).toBe('JOB_DATA_MISMATCH');
  });

  it('巡检：足够老的孤儿标记 orphan，过年轻任务被年龄过滤排除', async () => {
    jobState = { state: 'missing' };
    const youngTask = await makeTask({ ageMs: 1_000 });
    const oldTask = await makeTask({ ageMs: 120_000 });
    const report = await service.inspectEnqueued(admin(), 60_000);
    const orphan = report.records.find((r) => r.task.id === oldTask.id);
    expect(orphan).toBeTruthy();
    expect(orphan!.orphan).toBe(true);
    expect(orphan!.reason).toBe('ORPHAN_JOB_MISSING');
    expect(report.records.find((r) => r.task.id === youngTask.id)).toBeUndefined();
    expect(report.orphanCount).toBeGreaterThanOrEqual(1);
  });
});

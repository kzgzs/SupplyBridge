// SupplyBridge (c) 2026 www.djkz.top | 开发者: 微信 XTZDDJ / QQ 248197309 / admin@djkz.top
import { ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import {
  PurchaseOrderStatus,
  type OutboxTask,
  type PurchaseOrder,
} from '@prisma/client';
import type { AccessTokenPayload } from '../auth/auth.types';
import { PrismaService } from '../prisma/prisma.service';
import { OutboxQueue, type OutboxJobInspection } from './outbox.queue';

export type OutboxRecoveryReason =
  | 'ORPHAN_JOB_MISSING'
  | 'JOB_ACTIVE'
  | 'JOB_WAITING'
  | 'JOB_DELAYED'
  | 'JOB_FAILED'
  | 'JOB_COMPLETED'
  | 'JOB_UNKNOWN'
  | 'JOB_DATA_MISMATCH'
  | 'JOB_QUERY_FAILED'
  | 'PURCHASE_TERMINAL'
  | 'NOT_ENQUEUED'
  | 'NOT_DEAD'
  | 'DEAD_AMBIGUOUS_EXTERNAL'
  | 'DEAD_REPLAYED'
  | 'TASK_TOO_YOUNG';

export interface OutboxRecoveryRecord {
  task: OutboxTask;
  jobState: OutboxJobInspection['state'];
  orphan: boolean;
  safeToRecover: boolean;
  reason: OutboxRecoveryReason;
  purchaseOrder: PurchaseOrder | null;
}

export interface OutboxRecoveryActionResult {
  outboxId: string;
  action:
    | 'REQUEUED'
    | 'JOB_RETRIED'
    | 'MARKED_COMPLETED'
    | 'NO_OP_JOB_PRESENT'
    | 'BLOCKED';
  reason: OutboxRecoveryReason;
}

const DEFAULT_ORPHAN_AGE_MS = 60 * 1000;
const PURCHASE_CREATION_TOPIC = 'supplier.purchase_order.created';
const ACTIVE_JOB_STATES = new Set(['active', 'waiting', 'prioritized', 'waiting-children', 'delayed']);
const PURCHASE_BLOCKED_STATUSES = new Set<PurchaseOrderStatus>([
  PurchaseOrderStatus.ACCEPTED,
  PurchaseOrderStatus.SHIPPED,
  PurchaseOrderStatus.RECEIVED,
  PurchaseOrderStatus.REJECTED,
  PurchaseOrderStatus.CANCELLED,
]);

@Injectable()
export class OutboxRecoveryService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly queue: OutboxQueue,
  ) {}

  static orphanAgeMs(value?: string): number {
    const parsed = Number(process.env.OUTBOX_ORPHAN_JOB_AGE_MS ?? value);
    return Number.isFinite(parsed) && parsed >= 0 ? parsed : DEFAULT_ORPHAN_AGE_MS;
  }

  async inspectEnqueued(
    user: AccessTokenPayload,
    orphanAgeMs = OutboxRecoveryService.orphanAgeMs(),
  ): Promise<{ generatedAt: Date; orphanAgeMs: number; records: OutboxRecoveryRecord[]; orphanCount: number }> {
    const cutoff = new Date(Date.now() - orphanAgeMs);
    const supplierPoIds = user.role === 'SUPPLIER_USER'
      ? (await this.prisma.purchaseOrder.findMany({
          where: { tenantId: user.tenantId, supplierId: user.supplierId ?? '__none__' },
          select: { id: true },
        })).map((po) => po.id)
      : null;

    const tasks = await this.prisma.outboxTask.findMany({
      where: {
        tenantId: user.tenantId,
        status: 'ENQUEUED',
        OR: [
          { enqueuedAt: { lte: cutoff } },
          { enqueuedAt: null, updatedAt: { lte: cutoff } },
        ],
        ...(supplierPoIds ? { idempotencyKey: { in: supplierPoIds } } : {}),
      },
      take: 100,
      orderBy: [{ enqueuedAt: 'asc' }, { createdAt: 'asc' }],
    });

    const records: OutboxRecoveryRecord[] = [];
    for (const task of tasks) {
      records.push(await this.inspectTask(user, task, cutoff));
    }
    return {
      generatedAt: new Date(),
      orphanAgeMs,
      records,
      orphanCount: records.filter((record) => record.orphan).length,
    };
  }

  async recover(
    user: AccessTokenPayload,
    outboxId: string,
  ): Promise<OutboxRecoveryActionResult> {
    if (user.role === 'SUPPLIER_USER') {
      throw new ForbiddenException('供应商用户不能恢复系统 Outbox 任务');
    }
    const task = await this.prisma.outboxTask.findFirst({
      where: { id: outboxId, tenantId: user.tenantId },
    });
    if (!task) throw new NotFoundException('Outbox 任务不存在或无权访问');
    if (task.status !== 'ENQUEUED') {
      return { outboxId, action: 'BLOCKED', reason: 'NOT_ENQUEUED' };
    }

    const inspection = await this.queue.inspectJob(outboxId);
    const purchaseOrder = await this.loadPurchaseOrder(user.tenantId, task);
    const purchaseSafety = this.purchaseSafety(purchaseOrder);
    if (!purchaseSafety.safe) {
      await this.audit(user, outboxId, 'outbox.recovery_blocked', purchaseSafety.reason);
      return { outboxId, action: 'BLOCKED', reason: purchaseSafety.reason };
    }
    if (inspection.dataMatches === false) {
      await this.audit(user, outboxId, 'outbox.recovery_blocked', 'JOB_DATA_MISMATCH');
      return { outboxId, action: 'BLOCKED', reason: 'JOB_DATA_MISMATCH' };
    }

    switch (inspection.state) {
      case 'missing': {
        const now = new Date();
        const claimRows = await this.prisma.$queryRaw<Array<{ lease_version: bigint }>>`
          UPDATE "outbox_tasks"
          SET "lease_version" = "lease_version" + 1,
              "lease_holder" = 'outbox-recovery',
              "lease_token" = NULL,
              "leased_at" = ${now},
              "lease_expires_at" = ${now},
              "last_error" = NULL,
              "updated_at" = ${now}
          WHERE "id" = ${outboxId}::uuid
            AND "tenant_id" = ${user.tenantId}::uuid
            AND "status" = 'ENQUEUED'
            AND "updated_at" = ${task.updatedAt}
          AND ("lease_expires_at" IS NULL OR "lease_expires_at" <= ${now})
          RETURNING "lease_version"
        `;
        if (claimRows.length === 0) {
          return { outboxId, action: 'BLOCKED', reason: 'JOB_UNKNOWN' };
        }
        const claimedLeaseVersion = Number(claimRows[0].lease_version);
        try {
          await this.queue.enqueue(outboxId);
        } catch (error) {
          const message = error instanceof Error ? error.message : String(error);
          await this.prisma.outboxTask.updateMany({
            where: {
              id: outboxId,
              tenantId: user.tenantId,
              status: 'ENQUEUED',
              leaseVersion: claimedLeaseVersion,
              leaseHolder: 'outbox-recovery',
            },
            data: { lastError: `重新入队结果不明确：${message}` },
          });
          await this.audit(user, outboxId, 'outbox.recovery_uncertain', message);
          return { outboxId, action: 'BLOCKED', reason: 'JOB_QUERY_FAILED' };
        }
        await this.audit(user, outboxId, 'outbox.recovered', 'missing job requeued');
        return { outboxId, action: 'REQUEUED', reason: 'ORPHAN_JOB_MISSING' };
      }
      case 'failed': {
        if (!inspection.job || !inspection.dataMatches) {
          return { outboxId, action: 'BLOCKED', reason: 'JOB_DATA_MISMATCH' };
        }
        await this.queue.retryJob(inspection.job);
        await this.audit(user, outboxId, 'outbox.job_retried', 'failed BullMQ job retried');
        return { outboxId, action: 'JOB_RETRIED', reason: 'JOB_FAILED' };
      }
      case 'completed': {
        const now = new Date();
        let claimed = false;
        await this.prisma.$transaction(async (tx) => {
          const result = await tx.outboxTask.updateMany({
            where: { id: outboxId, tenantId: user.tenantId, status: 'ENQUEUED' },
            data: { status: 'COMPLETED', processedAt: now, lastError: null },
          });
          claimed = result.count === 1;
          if (!claimed) return;
          await tx.auditLog.create({
            data: {
              tenantId: user.tenantId,
              actorId: user.sub || null,
              action: 'outbox.completion_reconciled',
              resourceType: 'outbox_task',
              targetId: outboxId,
            },
          });
        });
        return {
          outboxId,
          action: claimed ? 'MARKED_COMPLETED' : 'NO_OP_JOB_PRESENT',
          reason: 'JOB_COMPLETED',
        };
      }
      case 'active':
      case 'waiting':
      case 'prioritized':
      case 'waiting-children':
      case 'delayed':
        return {
          outboxId,
          action: 'NO_OP_JOB_PRESENT',
          reason: inspection.state === 'active' ? 'JOB_ACTIVE' : 'JOB_WAITING',
        };
      default: {
        const reason = inspection.state === 'query_failed'
          ? 'JOB_QUERY_FAILED'
            : 'JOB_UNKNOWN';
        await this.audit(user, outboxId, 'outbox.recovery_blocked', reason);
        return { outboxId, action: 'BLOCKED', reason };
      }
    }
  }

  /** 第九十一阶段：死信清单（只读）。 */
  async listDead(user: AccessTokenPayload) {
    const tasks = await this.prisma.outboxTask.findMany({
      where: { tenantId: user.tenantId, status: 'DEAD' },
      select: {
        id: true, topic: true, idempotencyKey: true, attempts: true, maxAttempts: true,
        lastError: true, externalCallStartedAt: true, externalCallCompletedAt: true,
        createdAt: true, updatedAt: true,
      },
      orderBy: { updatedAt: 'desc' },
      take: 100,
    });
    return {
      generatedAt: new Date(),
      records: tasks.map((t) => ({
        ...t,
        ambiguousExternalCall: Boolean(t.externalCallStartedAt && !t.externalCallCompletedAt),
      })),
    };
  }

  /** 第九十一阶段：死信人工重放。
   *  守卫：仅管理员；采购已终态阻止；外部调用已开始且未完成（结果不明确）阻止——必须先走采购核实流程，
   *  防止重复建单。重放=原子抢占（status DEAD + updatedAt 乐观锁）→ 重置 attempts → 重新入队，全程审计。 */
  async replayDead(user: AccessTokenPayload, outboxId: string): Promise<OutboxRecoveryActionResult> {
    if (user.role === 'SUPPLIER_USER' || user.role === 'MERCHANT_STAFF') {
      throw new ForbiddenException('仅管理员可重放死信任务');
    }
    const task = await this.prisma.outboxTask.findFirst({
      where: { id: outboxId, tenantId: user.tenantId },
    });
    if (!task) throw new NotFoundException('Outbox 任务不存在或无权访问');
    if (task.status !== 'DEAD') {
      return { outboxId, action: 'BLOCKED', reason: 'NOT_DEAD' };
    }
    if (task.externalCallStartedAt && !task.externalCallCompletedAt) {
      await this.audit(user, outboxId, 'outbox.dead_replay_blocked', 'DEAD_AMBIGUOUS_EXTERNAL');
      return { outboxId, action: 'BLOCKED', reason: 'DEAD_AMBIGUOUS_EXTERNAL' };
    }
    const purchaseOrder = await this.loadPurchaseOrder(user.tenantId, task);
    const purchaseSafety = this.purchaseSafety(purchaseOrder);
    if (!purchaseSafety.safe) {
      await this.audit(user, outboxId, 'outbox.dead_replay_blocked', purchaseSafety.reason);
      return { outboxId, action: 'BLOCKED', reason: purchaseSafety.reason };
    }

    const now = new Date();
    const claimed = await this.prisma.outboxTask.updateMany({
      where: { id: outboxId, tenantId: user.tenantId, status: 'DEAD', updatedAt: task.updatedAt },
      data: {
        status: 'ENQUEUED', attempts: 0, lastError: null, processedAt: null,
        availableAt: now, enqueuedAt: now,
        leaseVersion: { increment: 1 }, leaseHolder: null, leaseToken: null, leasedAt: null, leaseExpiresAt: null,
      },
    });
    if (claimed.count !== 1) {
      return { outboxId, action: 'BLOCKED', reason: 'JOB_UNKNOWN' };
    }
    try {
      await this.queue.enqueue(outboxId);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      await this.prisma.outboxTask.updateMany({
        where: { id: outboxId, tenantId: user.tenantId, status: 'ENQUEUED' },
        data: { lastError: `死信重放入队结果不明确：${message}` },
      });
      await this.audit(user, outboxId, 'outbox.dead_replay_uncertain', message);
      return { outboxId, action: 'BLOCKED', reason: 'JOB_QUERY_FAILED' };
    }
    await this.audit(user, outboxId, 'outbox.dead_replayed', `topic=${task.topic} attempts重置`);
    return { outboxId, action: 'REQUEUED', reason: 'DEAD_REPLAYED' };
  }

  private async inspectTask(
    user: AccessTokenPayload,
    task: OutboxTask,
    cutoff: Date,
  ): Promise<OutboxRecoveryRecord> {
    const jobState = await this.queue.inspectJob(task.id);
    const purchaseOrder = await this.loadPurchaseOrder(user.tenantId, task);
    const oldEnough = this.taskReferenceTime(task) <= cutoff;
    const purchaseSafety = this.purchaseSafety(purchaseOrder);
    const orphan = oldEnough && jobState.state === 'missing' && purchaseSafety.safe;
    let reason: OutboxRecoveryReason;
    if (!oldEnough) reason = 'TASK_TOO_YOUNG';
    else if (!purchaseSafety.safe) reason = purchaseSafety.reason;
    else reason = this.reasonForJobState(jobState);

    return {
      task,
      jobState: jobState.state,
      orphan,
      safeToRecover: orphan,
      reason,
      purchaseOrder,
    };
  }

  private reasonForJobState(job: OutboxJobInspection): OutboxRecoveryReason {
    if (job.state === 'missing') return 'ORPHAN_JOB_MISSING';
    if (job.state === 'active') return 'JOB_ACTIVE';
    if (job.state === 'delayed') return 'JOB_DELAYED';
    if (job.state === 'failed') return 'JOB_FAILED';
    if (job.state === 'completed') return 'JOB_COMPLETED';
    if (job.state === 'query_failed') return 'JOB_QUERY_FAILED';
    if (job.dataMatches === false) return 'JOB_DATA_MISMATCH';
    if (ACTIVE_JOB_STATES.has(job.state)) return 'JOB_WAITING';
    return 'JOB_UNKNOWN';
  }

  private purchaseSafety(purchaseOrder: PurchaseOrder | null): {
    safe: boolean;
    reason: OutboxRecoveryReason;
  } {
    if (!purchaseOrder) return { safe: true, reason: 'ORPHAN_JOB_MISSING' };
    if (PURCHASE_BLOCKED_STATUSES.has(purchaseOrder.status)) {
      return { safe: false, reason: 'PURCHASE_TERMINAL' };
    }
    return { safe: true, reason: 'ORPHAN_JOB_MISSING' };
  }

  private async loadPurchaseOrder(tenantId: string, task: OutboxTask): Promise<PurchaseOrder | null> {
    if (task.topic !== PURCHASE_CREATION_TOPIC || !task.idempotencyKey) return null;
    return this.prisma.purchaseOrder.findFirst({
      where: { id: task.idempotencyKey, tenantId },
    });
  }

  private taskReferenceTime(task: OutboxTask): Date {
    return task.enqueuedAt ?? task.updatedAt;
  }

  private async audit(
    user: AccessTokenPayload,
    outboxId: string,
    action: string,
    message: string,
  ): Promise<void> {
    await this.prisma.auditLog.create({
      data: {
        tenantId: user.tenantId,
        actorId: user.sub || null,
        action,
        resourceType: 'outbox_task',
        targetId: outboxId,
        metadata: { message },
      },
    });
  }
}

// SupplyBridge (c) 2026 www.djkz.top | 开发者: 微信 XTZDDJ / QQ 248197309 / admin@djkz.top
import { Injectable, Logger } from '@nestjs/common';
import {
  InventoryIssueSeverity,
  InventoryIssueStatus,
  InventoryIssueType,
  Prisma,
  ReservationStatus,
} from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { InventoryReservationService } from './inventory-reservation.service';
import { InventoryAlertService } from './inventory-alert.service';

type TransactionClient = Prisma.TransactionClient;

const DEFAULT_RESERVATION_TTL_MS = 15 * 60 * 1000;
const DEFAULT_SNAPSHOT_STALE_MS = 4 * 60 * 60 * 1000;
const DEFAULT_SCAN_INTERVAL_MS = 60 * 1000;

interface ScanOptions {
  tenantId?: string;
  now?: Date;
  reservationTtlMs?: number;
}

interface ReconcileOptions extends ScanOptions {
  snapshotStaleMs?: number;
}

interface PendingIssue {
  tenantId?: string;
  type: InventoryIssueType;
  severity: InventoryIssueSeverity;
  fingerprint: string;
  supplierProductId?: string | null;
  skuId?: string | null;
  reservationId?: string | null;
  orderId?: string | null;
  purchaseOrderId?: string | null;
  summary: string;
  details?: Prisma.InputJsonObject;
}

export interface ScanResult {
  scanned: number;
  expired: number;
  retained: number;
}

export interface ReconcileResult {
  tenants: number;
  opened: number;
  updated: number;
  resolved: number;
  activeIssues: number;
}

function positiveNumber(value: string | undefined, fallback: number): number {
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

@Injectable()
export class InventoryMaintenanceService {
  private readonly logger = new Logger(InventoryMaintenanceService.name);
  constructor(
    private readonly prisma: PrismaService,
    private readonly reservations: InventoryReservationService,
    private readonly alerts: InventoryAlertService,
  ) {}

  static ttlMs(): number {
    return positiveNumber(process.env.INVENTORY_RESERVATION_TTL_MS, DEFAULT_RESERVATION_TTL_MS);
  }

  static snapshotStaleMs(): number {
    return positiveNumber(process.env.INVENTORY_SNAPSHOT_STALE_MS, DEFAULT_SNAPSHOT_STALE_MS);
  }

  static scanIntervalMs(): number {
    return positiveNumber(process.env.INVENTORY_MAINTENANCE_INTERVAL_MS, DEFAULT_SCAN_INTERVAL_MS);
  }

  private async tenantIds(tenantId?: string): Promise<string[]> {
    if (tenantId) return [tenantId];
    return (await this.prisma.tenant.findMany({ select: { id: true } })).map((t) => t.id);
  }

  async scanExpirations(options: ScanOptions = {}): Promise<ScanResult> {
    const now = options.now ?? new Date();
    const ttlMs = options.reservationTtlMs ?? InventoryMaintenanceService.ttlMs();
    const cutoff = new Date(now.getTime() - ttlMs);
    const result: ScanResult = { scanned: 0, expired: 0, retained: 0 };

    for (const tenantId of await this.tenantIds(options.tenantId)) {
      const candidates = await this.prisma.inventoryReservation.findMany({
        where: {
          tenantId,
          status: ReservationStatus.PENDING,
          submittedAt: null,
          createdAt: { lte: cutoff },
        },
        select: { id: true },
      });
      if (candidates.length === 0) continue;

      const tenantResult = await this.prisma.$transaction(async (tx) => {
        const ids = candidates.map((c) => c.id);
        await tx.$queryRaw`
          SELECT id
          FROM inventory_reservations
          WHERE id = ANY(${ids}::uuid[])
          FOR UPDATE
        `;

        let expired = 0;
        let retained = 0;
        for (const id of ids) {
          const reservation = await tx.inventoryReservation.findUnique({
            where: { id },
            include: { purchaseOrder: true },
          });
          if (
            !reservation ||
            reservation.status !== ReservationStatus.PENDING ||
            reservation.submittedAt ||
            reservation.createdAt > cutoff
          ) {
            continue;
          }

          result.scanned += 1;
          const creationTasks = reservation.purchaseOrderId
            ? await tx.outboxTask.findMany({
                where: {
                  tenantId,
                  topic: 'supplier.purchase_order.created',
                  idempotencyKey: reservation.purchaseOrderId,
                },
              })
            : [];
          const po = reservation.purchaseOrder;
          const activeTask = creationTasks.some((t) => t.status === 'PENDING' || t.status === 'ENQUEUED');
          const ambiguousTask = creationTasks.some((t) => t.status === 'DEAD' || t.status === 'FAILED');
          const poBlocksExpiry =
            po?.supplierOrderNumber ||
            po?.status === 'ACCEPTED' ||
            po?.status === 'SHIPPED' ||
            po?.status === 'RECEIVED';

          if (activeTask || ambiguousTask || poBlocksExpiry) {
            retained += 1;
            continue;
          }

          const didExpire = await this.reservations.expire(tx, {
            tenantId,
            reservationId: id,
            reason: '预留超过 TTL 且未提交供应商，扫描任务自动过期',
            idempotencyKey: `${id}:expire:scan`,
          });
          if (didExpire) expired += 1;
          else retained += 1;
        }
        return { expired, retained };
      });

      result.expired += tenantResult.expired;
      result.retained += tenantResult.retained;
    }

    if (result.expired > 0) {
      this.logger.log(`库存预留扫描完成：过期 ${result.expired}，保留 ${result.retained}`);
    }
    return result;
  }

  private async persistIssue(
    tx: TransactionClient,
    now: Date,
    issue: PendingIssue,
  ): Promise<'opened' | 'updated'> {
    if (!issue.tenantId) throw new Error('库存对账异常缺少租户标识');
    const data = {
      severity: issue.severity,
      fingerprint: issue.fingerprint,
      supplierProductId: issue.supplierProductId ?? null,
      skuId: issue.skuId ?? null,
      reservationId: issue.reservationId ?? null,
      orderId: issue.orderId ?? null,
      purchaseOrderId: issue.purchaseOrderId ?? null,
      summary: issue.summary,
      details: issue.details as Prisma.InputJsonValue,
    };
    const existing = await tx.inventoryReconciliationIssue.findUnique({
      where: {
        tenantId_type_fingerprint: {
          tenantId: issue.tenantId,
          type: issue.type,
          fingerprint: issue.fingerprint,
        },
      },
    });

    if (existing) {
      const ignoredAgain =
        existing.status === InventoryIssueStatus.IGNORED &&
        issue.severity !== InventoryIssueSeverity.CRITICAL;
      await tx.inventoryReconciliationIssue.update({
        where: { id: existing.id },
        data: {
          status: ignoredAgain ? InventoryIssueStatus.IGNORED : InventoryIssueStatus.OPEN,
          lastSeenAt: now,
          severity: issue.severity,
          summary: issue.summary,
          details: issue.details as Prisma.InputJsonValue,
          resolvedAt: ignoredAgain ? existing.resolvedAt : null,
        },
      });
      await this.alerts.raise(
        {
          tenantId: issue.tenantId,
          type: issue.type,
          severity: issue.severity,
          targetType: 'inventory_issue',
          targetId: existing.id,
          title: issue.summary,
          message: issue.summary,
        },
        tx,
      );
      return 'updated';
    }
    const created = await tx.inventoryReconciliationIssue.create({
      data: {
        tenantId: issue.tenantId,
        ...data,
        type: issue.type,
        detectedAt: now,
      },
    });
    await this.alerts.raise(
      {
        tenantId: issue.tenantId,
        type: issue.type,
        severity: issue.severity,
        targetType: 'inventory_issue',
        targetId: created.id,
        title: issue.summary,
        message: issue.summary,
      },
      tx,
    );
    return 'opened';
  }

  async reconcile(options: ReconcileOptions = {}): Promise<ReconcileResult> {
    const now = options.now ?? new Date();
    const staleMs = options.snapshotStaleMs ?? InventoryMaintenanceService.snapshotStaleMs();
    const ttlMs = options.reservationTtlMs ?? InventoryMaintenanceService.ttlMs();
    const staleBefore = new Date(now.getTime() - staleMs);
    const agedBefore = new Date(now.getTime() - ttlMs);
    const output: ReconcileResult = {
      tenants: 0,
      opened: 0,
      updated: 0,
      resolved: 0,
      activeIssues: 0,
    };

    for (const tenantId of await this.tenantIds(options.tenantId)) {
      const fingerprints = new Set<string>();
      let tenantOpened = 0;
      let tenantUpdated = 0;
      let tenantResolved = 0;
      let tenantActiveIssues = 0;

      await this.prisma.$transaction(async (tx) => {
        const priorOpenIssues = await tx.inventoryReconciliationIssue.findMany({
          where: { tenantId, status: InventoryIssueStatus.OPEN },
          select: { id: true, type: true },
        });
        await tx.inventoryReconciliationIssue.updateMany({
          where: { tenantId, status: InventoryIssueStatus.OPEN },
          data: { status: InventoryIssueStatus.RESOLVED, resolvedAt: now },
        });
        for (const prior of priorOpenIssues) {
          await this.alerts.resolve(
            { tenantId, type: prior.type, targetType: 'inventory_issue', targetId: prior.id },
            tx,
          );
        }

        const addIssue = async (issue: PendingIssue) => {
          const withTenant: PendingIssue = { ...issue, tenantId } as PendingIssue & { tenantId: string };
          const state = await this.persistIssue(tx, now, withTenant);
          fingerprints.add(`${issue.type}:${issue.fingerprint}`);
          if (state === 'opened') tenantOpened += 1;
          else tenantUpdated += 1;
        };

        const supplierProducts = await tx.supplierProduct.findMany({
          where: { tenantId, isActive: true },
          select: { id: true },
        });

        for (const product of supplierProducts) {
          const snapshot = await tx.inventorySnapshot.findFirst({
            where: { tenantId, supplierProductId: product.id },
            orderBy: { observedAt: 'desc' },
          });
          const activeReservations = await tx.inventoryReservation.aggregate({
            where: {
              tenantId,
              supplierProductId: product.id,
              status: { in: [ReservationStatus.PENDING, ReservationStatus.CONFIRMED] },
            },
            _sum: { quantity: true },
          });
          const reservedQty = activeReservations._sum.quantity ?? 0;

          if (!snapshot) {
            await addIssue({
              type: InventoryIssueType.SNAPSHOT_MISSING,
              severity: reservedQty > 0 ? InventoryIssueSeverity.CRITICAL : InventoryIssueSeverity.WARNING,
              fingerprint: product.id,
              supplierProductId: product.id,
              summary: reservedQty > 0 ? '缺少库存快照但存在有效预留' : '缺少库存快照',
              details: { reservedQty },
            });
            continue;
          }

          if (snapshot.observedAt < staleBefore) {
            await addIssue({
              type: InventoryIssueType.SNAPSHOT_STALE,
              fingerprint: product.id,
              severity: InventoryIssueSeverity.WARNING,
              supplierProductId: product.id,
              summary: '库存快照已超过有效时间',
              details: { observedAt: snapshot.observedAt, quantity: snapshot.quantity },
            });
          }
          if (snapshot.quantity < 0) {
            await addIssue({
              type: InventoryIssueType.SNAPSHOT_QUANTITY_INVALID,
              fingerprint: product.id,
              severity: InventoryIssueSeverity.CRITICAL,
              supplierProductId: product.id,
              summary: '库存快照数量为负数',
              details: { quantity: snapshot.quantity },
            });
          }
          if (reservedQty > snapshot.quantity) {
            await addIssue({
              type: InventoryIssueType.OVER_RESERVED,
              fingerprint: product.id,
              severity: InventoryIssueSeverity.CRITICAL,
              supplierProductId: product.id,
              summary: '有效预留数量超过最新供应商快照',
              details: { snapshotQuantity: snapshot.quantity, reservedQty },
            });
          }
        }

        const reservations = await tx.inventoryReservation.findMany({
          where: { tenantId },
          include: {
            order: true,
            orderItem: true,
            purchaseOrder: { include: { items: true } },
            movements: true,
          },
        });
        const poIds = [...new Set(reservations.map((r) => r.purchaseOrderId).filter((id): id is string => Boolean(id)))];
        const creationTasks = await tx.outboxTask.findMany({
          where: { tenantId, topic: 'supplier.purchase_order.created', idempotencyKey: { in: poIds } },
        });

        for (const reservation of reservations) {
          const base = {
            fingerprint: reservation.id,
            supplierProductId: reservation.supplierProductId,
            skuId: reservation.skuId,
            reservationId: reservation.id,
            orderId: reservation.orderId,
            purchaseOrderId: reservation.purchaseOrderId,
          };
          const po = reservation.purchaseOrder;
          const tasks = po ? creationTasks.filter((t) => t.idempotencyKey === po.id) : [];

          if (reservation.orderItem.orderId !== reservation.orderId) {
            await addIssue({
              ...base,
              type: InventoryIssueType.RESERVATION_ASSOCIATION_MISSING,
              severity: InventoryIssueSeverity.CRITICAL,
              summary: '预留订单明细不属于关联订单',
            });
          }
          if (reservation.orderItem.skuId !== reservation.skuId) {
            await addIssue({
              ...base,
              type: InventoryIssueType.RESERVATION_ASSOCIATION_MISSING,
              severity: InventoryIssueSeverity.CRITICAL,
              summary: '预留 SKU 与订单明细 SKU 不一致',
            });
          }
          if (po && po.orderId !== reservation.orderId) {
            await addIssue({
              ...base,
              type: InventoryIssueType.RESERVATION_ASSOCIATION_MISSING,
              severity: InventoryIssueSeverity.CRITICAL,
              summary: '采购单不属于预留订单',
            });
          }
          if (po) {
            const linkedItem = po.items.find(
              (item) => item.orderItemId === reservation.orderItemId && item.supplierProductId === reservation.supplierProductId,
            );
            if (!linkedItem) {
              await addIssue({
                ...base,
                type: InventoryIssueType.RESERVATION_ASSOCIATION_MISSING,
                severity: InventoryIssueSeverity.CRITICAL,
                summary: '采购单明细与预留无法对应',
              });
            }
          }

          const isActive = reservation.status === ReservationStatus.PENDING || reservation.status === ReservationStatus.CONFIRMED;
          const orderTerminated = reservation.order.status === 'CANCELLED' || reservation.order.status === 'REFUNDED';
          const poTerminated = po?.status === 'CANCELLED' || po?.status === 'REJECTED';
          if (isActive && (orderTerminated || poTerminated)) {
            await addIssue({
              ...base,
              type: InventoryIssueType.ACTIVE_AFTER_BUSINESS_TERMINATED,
              severity: InventoryIssueSeverity.CRITICAL,
              summary: '订单或采购单已终止但预留仍占用库存',
              details: { orderStatus: reservation.order.status, poStatus: po?.status },
            });
          }

          if (po && reservation.status === ReservationStatus.PENDING && ['ACCEPTED', 'SHIPPED', 'RECEIVED'].includes(po.status)) {
            await addIssue({
              ...base,
              type: InventoryIssueType.RESERVATION_STATUS_MISMATCH,
              severity: InventoryIssueSeverity.CRITICAL,
              summary: '采购单已进入后续履约状态但预留仍未确认',
              details: { poStatus: po.status },
            });
          }
          if (po && reservation.status === ReservationStatus.CONFIRMED && ['DRAFT', 'PENDING_ACCEPTANCE', 'MANUAL_REVIEW'].includes(po.status)) {
            await addIssue({
              ...base,
              type: InventoryIssueType.RESERVATION_STATUS_MISMATCH,
              severity: InventoryIssueSeverity.WARNING,
              summary: '预留已确认但采购单尚未进入接单状态',
              details: { poStatus: po.status },
            });
          }

          if (reservation.status === ReservationStatus.PENDING) {
            const aged = reservation.createdAt <= agedBefore;
            if (reservation.submittedAt && aged && po?.status === 'PENDING_ACCEPTANCE') {
              await addIssue({
                ...base,
                type: InventoryIssueType.AGED_UNCONFIRMED_PURCHASE,
                severity: InventoryIssueSeverity.WARNING,
                summary: '采购请求已提交但超过 TTL 未获供应商确认',
                details: { submittedAt: reservation.submittedAt },
              });
            }
            if (!reservation.submittedAt) {
              const blockedTask = tasks.some((t) => t.status === 'ENQUEUED' || t.status === 'DEAD' || t.status === 'FAILED');
              if (blockedTask) {
                await addIssue({
                  ...base,
                  type: InventoryIssueType.AMBIGUOUS_EXTERNAL_PURCHASE,
                  severity: InventoryIssueSeverity.CRITICAL,
                  summary: '供应商采购任务状态异常，外部结果不明确，保留预留',
                  details: { tasks: tasks.map((t) => ({ status: t.status, lastError: t.lastError })) },
                });
              }
            }
          }

          const reserveMovements = reservation.movements.filter((m) => m.type === 'RESERVE');
          const confirmMovements = reservation.movements.filter((m) => m.type === 'CONFIRM');
          const releaseMovements = reservation.movements.filter((m) => m.type === 'RELEASE');
          const expireMovements = reservation.movements.filter((m) => m.type === 'EXPIRE');

          if (reserveMovements.length > 1) {
            await addIssue({
              ...base,
              type: InventoryIssueType.DUPLICATE_MOVEMENT,
              severity: InventoryIssueSeverity.CRITICAL,
              summary: '存在重复预留库存变动',
            });
          }
          const expectedTerminalMovement = reservation.status === ReservationStatus.RELEASED ? releaseMovements.length : reservation.status === ReservationStatus.EXPIRED ? expireMovements.length : 0;
          if (reservation.status !== ReservationStatus.PENDING && reservation.status !== ReservationStatus.CONFIRMED && expectedTerminalMovement !== 1) {
            await addIssue({
              ...base,
              type: InventoryIssueType.MOVEMENT_LEDGER_MISMATCH,
              severity: InventoryIssueSeverity.CRITICAL,
              summary: '终态预留缺少或存在多个释放/过期变动',
              details: { release: releaseMovements.length, expire: expireMovements.length },
            });
          }
          if (reservation.status === ReservationStatus.CONFIRMED && confirmMovements.length !== 1) {
            await addIssue({
              ...base,
              type: InventoryIssueType.MOVEMENT_LEDGER_MISMATCH,
              severity: InventoryIssueSeverity.CRITICAL,
              summary: '已确认预留的确认变动数量不正确',
            });
          }
          const ledgerSum = reservation.movements.reduce((sum, movement) => sum + movement.quantity, 0);
          const expectedSum = isActive ? reservation.quantity : 0;
          if (reserveMovements.length >= 1 && ledgerSum !== expectedSum) {
            await addIssue({
              ...base,
              type: InventoryIssueType.MOVEMENT_LEDGER_MISMATCH,
              severity: InventoryIssueSeverity.CRITICAL,
              summary: '库存变动合计无法解释预留状态',
              details: { ledgerSum, expectedSum },
            });
          }
        }

        tenantActiveIssues = await tx.inventoryReconciliationIssue.count({
          where: { tenantId, status: InventoryIssueStatus.OPEN },
        });
      });

      output.tenants += 1;
      output.opened += tenantOpened;
      output.updated += tenantUpdated;
      output.resolved += tenantResolved;
      output.activeIssues += tenantActiveIssues;
    }

    return output;
  }

  listIssues(tenantId: string) {
    return this.prisma.inventoryReconciliationIssue.findMany({
      where: { tenantId },
      orderBy: [{ status: 'asc' }, { lastSeenAt: 'desc' }],
    });
  }
}


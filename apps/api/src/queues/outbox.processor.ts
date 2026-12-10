// SupplyBridge (c) 2026 www.djkz.top | 开发者: 微信 XTZDDJ / QQ 248197309 / admin@djkz.top
import { Injectable } from '@nestjs/common';
import { AlibabaPurchaseMode, Prisma, PurchaseOrderStatus, type OutboxTask } from '@prisma/client';
import { createHmac, randomUUID } from 'node:crypto';
import { PrismaService } from '../prisma/prisma.service';
import { SupplierConnectorRouter } from '../connectors/supplier-connector.router';
import { SupplierTimeoutError } from '../connectors/supplier-connector.types';
import { MockCatalogConnector } from '../connectors/mock-catalog.connector';
import { ConnectorError, type CreateSupplierOrderInput, type FenxiaoRelationship, type FenxiaoQualificationState, type RemotePurchaseMode } from '../connectors/connector-sdk';
import { decidePurchaseExistence } from '../connectors/purchase-recovery.policy';
import { FulfillmentStateService } from '../fulfillment/state-machine';
import { InventoryReservationService } from '../inventory/inventory-reservation.service';
import { PURCHASE_VERIFICATION_ORDER } from '../procurement/verification-order';
import { AlibabaProcurementService } from '../integrations/alibaba-procurement.service';
import { Alibaba1688BridgeConnector } from '../integrations/connectors/alibaba-1688/alibaba-1688-bridge.connector';
import {
  AlibabaAccountRouteException,
  AlibabaAccountRouter,
} from '../integrations/alibaba-account-router.service';

export class LeaseLostError extends Error {
  readonly code = 'LEASE_LOST';
  readonly retryable = true;
  constructor(message = 'Outbox 租约续租失败，当前 Worker 已放弃写回') {
    super(message);
    this.name = 'LeaseLostError';
  }
}

@Injectable()
export class OutboxProcessor {
  constructor(
    private readonly prisma: PrismaService,
    private readonly suppliers: SupplierConnectorRouter,
    private readonly catalog: MockCatalogConnector,
    private readonly states: FulfillmentStateService,
    private readonly inventoryReservations: InventoryReservationService,
    private readonly alibabaProcurement: AlibabaProcurementService,
    private readonly alibabaBridge: Alibaba1688BridgeConnector,
    private readonly accountRouter: AlibabaAccountRouter,
  ) {}

  private async raiseAlert(
    tenantId: string,
    action: string,
    supplierProductId: string,
    message: string,
  ): Promise<void> {
    const recent = await this.prisma.auditLog.count({
      where: {
        tenantId,
        action,
        targetId: supplierProductId,
        createdAt: { gt: new Date(Date.now() - 24 * 60 * 60 * 1000) },
      },
    });
    if (recent === 0) {
      await this.prisma.auditLog.create({
        data: {
          tenantId,
          action,
          resourceType: 'supplier_product',
          targetId: supplierProductId,
          metadata: { message },
        },
      });
    }
  }

  private async raisePurchaseOrderAlert(
    tenantId: string,
    action: string,
    purchaseOrderId: string,
    message: string,
  ): Promise<void> {
    const recent = await this.prisma.auditLog.count({
      where: {
        tenantId,
        action,
        targetId: purchaseOrderId,
        createdAt: { gt: new Date(Date.now() - 10 * 60 * 1000) },
      },
    });
    if (recent === 0) {
      await this.prisma.auditLog.create({
        data: {
          tenantId,
          action,
          resourceType: 'purchase_order',
          targetId: purchaseOrderId,
          metadata: { message },
        },
      });
    }
  }

  private backoff(attempts: number): Date {
    const base = Number(process.env.OUTBOX_BACKOFF_MS ?? 5000);
    const seconds = Math.min(300, (base / 1000) * 2 ** Math.min(attempts, 5));
    return new Date(Date.now() + seconds * 1000);
  }

  private mapExternalPurchaseStatus(status: string): {
    verificationResult: 'RECEIVED' | 'ACCEPTED' | 'REJECTED' | 'CANCELLED';
    purchaseStatus: PurchaseOrderStatus;
  } {
    switch (status) {
      case 'RECEIVED':
        return { verificationResult: 'RECEIVED', purchaseStatus: PurchaseOrderStatus.PENDING_ACCEPTANCE };
      case 'ACCEPTED':
        return { verificationResult: 'ACCEPTED', purchaseStatus: PurchaseOrderStatus.ACCEPTED };
      case 'REJECTED':
        return { verificationResult: 'REJECTED', purchaseStatus: PurchaseOrderStatus.REJECTED };
      case 'CANCELLED':
        return { verificationResult: 'CANCELLED', purchaseStatus: PurchaseOrderStatus.CANCELLED };
      case 'SHIPPED':
        return { verificationResult: 'ACCEPTED', purchaseStatus: PurchaseOrderStatus.SHIPPED };
      default:
        throw new ConnectorError(`供应商返回无法识别的采购状态：${status}`, 'UNKNOWN', false);
    }
  }

  private async syncOrderStatusInTransaction(
    tx: Prisma.TransactionClient,
    orderId: string,
  ): Promise<void> {
    const order = await tx.order.findUniqueOrThrow({
      where: { id: orderId },
      include: { purchaseOrders: { where: { isReplacement: false }, select: { status: true } } },
    });
    const statuses = order.purchaseOrders.map((po) => po.status);
    const active = statuses.filter(
      (status) => status !== 'CANCELLED' && status !== 'REJECTED',
    );
    if (
      active.length > 0 &&
      active.length === statuses.length &&
      active.every((status) => status === 'RECEIVED')
    ) {
      this.states.assertOrderTransition(order.status, 'COMPLETED');
      await tx.order.update({
        where: { id: orderId },
        data: { status: 'COMPLETED' },
      });
      return;
    }

    const next = this.states.deriveOrderStatus(order.status, statuses);
    if (next && next !== order.status) {
      this.states.assertOrderTransition(order.status, next);
      await tx.order.update({ where: { id: orderId }, data: { status: next } });
    }
  }

  private static readonly LEASE_MS = Number.isFinite(Number(process.env.OUTBOX_LEASE_MS))
    ? Number(process.env.OUTBOX_LEASE_MS)
    : 30_000;

  private static readonly NOT_FOUND_RECHECK_DELAY_MS = Number.isFinite(
    Number(process.env.PURCHASE_NOT_FOUND_RECHECK_DELAY_MS),
  )
    ? Number(process.env.PURCHASE_NOT_FOUND_RECHECK_DELAY_MS)
    : 30_000;

  private static readonly RENEW_INTERVAL_MS = Number.isFinite(
    Number(process.env.OUTBOX_LEASE_RENEW_INTERVAL_MS),
  )
    ? Number(process.env.OUTBOX_LEASE_RENEW_INTERVAL_MS)
    : Math.max(1_000, OutboxProcessor.LEASE_MS / 2);

  private readonly leaseHolder = `${process.env.COMPUTERNAME ?? process.env.HOSTNAME ?? 'api'}:${process.pid}`;

  private mapOutboxRow(row: Record<string, unknown>): OutboxTask {
    const date = (value: unknown) => (value instanceof Date ? value : value ? new Date(String(value)) : null);
    return {
      id: String(row.id),
      tenantId: String(row.tenant_id),
      topic: String(row.topic),
      idempotencyKey: row.idempotency_key ? String(row.idempotency_key) : null,
      payload: (row.payload ?? null) as OutboxTask['payload'],
      status: row.status as OutboxTask['status'],
      attempts: Number(row.attempts),
      maxAttempts: Number(row.max_attempts),
      leaseVersion: Number(row.lease_version ?? 0),
      leaseHolder: row.lease_holder ? String(row.lease_holder) : null,
      leaseToken: row.lease_token ? String(row.lease_token) : null,
      leasedAt: date(row.leased_at),
      externalCallStartedAt: date(row.external_call_started_at),
      externalCallCompletedAt: date(row.external_call_completed_at),
      leaseExpiresAt: date(row.lease_expires_at),
      availableAt: date(row.available_at) ?? new Date(),
      lastError: row.last_error ? String(row.last_error) : null,
      enqueuedAt: date(row.enqueued_at),
      processedAt: date(row.processed_at),
      createdAt: date(row.created_at) ?? new Date(),
      updatedAt: date(row.updated_at) ?? new Date(),
    };
  }

  async acquireLease(outboxId: string): Promise<OutboxTask | null> {
    const now = new Date();
    const expiresAt = new Date(now.getTime() + OutboxProcessor.LEASE_MS);
    const leaseToken = randomUUID();
    const rows = await this.prisma.$queryRaw<Array<Record<string, unknown>>>`
      UPDATE outbox_tasks
      SET attempts = attempts + 1,
          lease_version = lease_version + 1,
          lease_holder = ${this.leaseHolder},
          lease_token = ${leaseToken},
          leased_at = ${now},
          lease_expires_at = ${expiresAt},
          updated_at = ${now}
      WHERE id = ${outboxId}::uuid
        AND status = 'ENQUEUED'
        AND (lease_expires_at IS NULL OR lease_expires_at <= ${now})
      RETURNING *
    `;
    return rows[0] ? this.mapOutboxRow(rows[0]) : null;
  }

  async renewLease(task: OutboxTask, leaseMs = OutboxProcessor.LEASE_MS): Promise<boolean> {
    const now = new Date();
    const expiresAt = new Date(now.getTime() + leaseMs);
    const claimed = await this.prisma.outboxTask.updateMany({
      where: {
        id: task.id,
        status: 'ENQUEUED',
        leaseVersion: task.leaseVersion,
        leaseToken: task.leaseToken,
        leaseExpiresAt: { gt: now },
      },
      data: { leaseExpiresAt: expiresAt, updatedAt: now },
    });
    if (claimed.count === 1) {
      task.leaseExpiresAt = expiresAt;
      task.updatedAt = now;
    }
    return claimed.count === 1;
  }


  async executeWithLeaseRenewal<T>(
    task: OutboxTask,
    operation: () => Promise<T>,
  ): Promise<T> {
    let timer: NodeJS.Timeout | undefined;
    let leaseLost = false;
    let renewalInFlight: Promise<void> | undefined;
    const renew = async () => {
      try {
        if (!await this.renewLease(task)) leaseLost = true;
      } catch {
        leaseLost = true;
      }
    };
    timer = setInterval(() => {
      renewalInFlight = renew().finally(() => { renewalInFlight = undefined; });
    }, OutboxProcessor.RENEW_INTERVAL_MS);
    timer.unref?.();
    try {
      const data = await operation();
      if (renewalInFlight) await renewalInFlight.catch(() => {});
      if (leaseLost) throw new LeaseLostError();
      return data;
    } finally {
      if (timer) clearInterval(timer);
      if (renewalInFlight) await renewalInFlight.catch(() => {});
    }
  }

  private leaseIsCurrent(task: OutboxTask, at = new Date()): boolean {
    return task.status === 'ENQUEUED'
      && Boolean(task.leaseToken)
      && Boolean(task.leaseExpiresAt)
      && (task.leaseExpiresAt?.getTime() ?? 0) > at.getTime();
  }

  private assertLeaseCurrent(task: OutboxTask): void {
    if (!this.leaseIsCurrent(task)) throw new Error('Outbox 租约已失效，当前 Worker 写入被阻止');
  }

  private async markCreateCallStarted(task: OutboxTask): Promise<boolean> {
    const now = new Date();
    const rows = await this.prisma.$queryRaw<Array<{ id: string }>>`
      UPDATE outbox_tasks
      SET external_call_started_at = COALESCE(external_call_started_at, ${now}),
          updated_at = ${now}
      WHERE id = ${task.id}::uuid
        AND status = 'ENQUEUED'
        AND lease_version = ${task.leaseVersion}
        AND lease_token = ${task.leaseToken}
        AND lease_expires_at > ${now}
      RETURNING id
    `;
    return rows.length === 1;
  }

  private async markCreateCallCompleted(task: OutboxTask): Promise<void> {
    const now = new Date();
    await this.prisma.$executeRaw`
      UPDATE outbox_tasks
      SET external_call_completed_at = ${now},
          updated_at = ${now}
      WHERE id = ${task.id}::uuid
        AND status = 'ENQUEUED'
        AND lease_version = ${task.leaseVersion}
        AND lease_token = ${task.leaseToken}
        AND lease_expires_at > ${now}
        AND external_call_started_at IS NOT NULL
        AND external_call_completed_at IS NULL
    `;
  }

  private async completeCurrent(task: OutboxTask): Promise<OutboxTask> {
    const now = new Date();
    const claimed = await this.prisma.outboxTask.updateManyAndReturn({
      where: {
        id: task.id,
        status: 'ENQUEUED',
        leaseVersion: task.leaseVersion,
        leaseToken: task.leaseToken,
        leaseExpiresAt: { gt: now },
      },
      data: {
        status: 'COMPLETED',
        processedAt: now,
        lastError: null,
        leaseExpiresAt: now,
      },
    });
    if (claimed.length === 0) throw new Error('Outbox 租约已失效，完成写入被阻止');
    return claimed[0];
  }

  private async markDeadCurrent(task: OutboxTask, error: string): Promise<OutboxTask | null> {
    const now = new Date();
    const claimed = await this.prisma.outboxTask.updateManyAndReturn({
      where: {
        id: task.id,
        status: 'ENQUEUED',
        leaseVersion: task.leaseVersion,
        leaseToken: task.leaseToken,
        leaseExpiresAt: { gt: now },
      },
      data: {
        status: 'DEAD',
        lastError: error,
        processedAt: now,
        leaseExpiresAt: now,
      },
    });
    return claimed[0] ?? null;
  }

  private async scheduleRetryCurrent(task: OutboxTask, error: string): Promise<boolean> {
    const now = new Date();
    const claimed = await this.prisma.outboxTask.updateMany({
      where: {
        id: task.id,
        status: 'ENQUEUED',
        leaseVersion: task.leaseVersion,
        leaseToken: task.leaseToken,
        leaseExpiresAt: { gt: now },
      },
      data: {
        status: 'PENDING',
        availableAt: this.backoff(task.attempts),
        lastError: error,
        processedAt: null,
        leaseExpiresAt: now,
      },
    });
    return claimed.count === 1;
  }

  private async scheduleRetryCurrentAt(
    task: OutboxTask,
    availableAt: Date,
    error: string,
  ): Promise<boolean> {
    const now = new Date();
    const claimed = await this.prisma.outboxTask.updateMany({
      where: {
        id: task.id,
        status: 'ENQUEUED',
        leaseVersion: task.leaseVersion,
        leaseToken: task.leaseToken,
        leaseExpiresAt: { gt: now },
      },
      data: {
        status: 'PENDING',
        availableAt,
        lastError: error,
        processedAt: null,
        leaseExpiresAt: now,
      },
    });
    return claimed.count === 1;
  }

  private async completeCurrentInTransaction(tx: Prisma.TransactionClient, task: OutboxTask): Promise<void> {
    const now = new Date();
    const claimed = await tx.outboxTask.updateMany({
      where: {
        id: task.id,
        status: 'ENQUEUED',
        leaseVersion: task.leaseVersion,
        leaseToken: task.leaseToken,
        leaseExpiresAt: { gt: now },
      },
      data: {
        status: 'COMPLETED',
        processedAt: now,
        lastError: null,
        leaseExpiresAt: now,
      },
    });
    if (claimed.count === 0) throw new Error('Outbox 租约已失效，事务提交被阻止');
  }

  private async finalizeCancellationOutcome(
    current: OutboxTask,
    po: { id: string },
    action: string,
    message: string,
  ): Promise<void> {
    await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM purchase_orders WHERE id=${po.id}::uuid FOR UPDATE`;
      const latest = await tx.purchaseOrder.findFirstOrThrow({
        where: { id: po.id, tenantId: current.tenantId },
      });
      await tx.purchaseOrderVerification.create({
        data: {
          tenantId: current.tenantId,
          purchaseOrderId: po.id,
          method: 'AUTO_QUERY',
          result: latest.verificationResult ?? 'AMBIGUOUS',
          summary: message,
          details: {
            source: 'SUPPLIER_CANCEL',
            outcome: action,
            reasonCode: action,
            checkedAt: new Date().toISOString(),
          },
        },
      });
      await tx.auditLog.create({
        data: {
          tenantId: current.tenantId,
          action,
          resourceType: 'purchase_order',
          targetId: po.id,
          metadata: { message },
        },
      });
      const now = new Date();
      const claimed = await tx.outboxTask.updateMany({
        where: {
          id: current.id,
          status: 'ENQUEUED',
          leaseVersion: current.leaseVersion,
          leaseToken: current.leaseToken,
          leaseExpiresAt: { gt: now },
        },
        data: {
          status: 'DEAD',
          lastError: message,
          processedAt: now,
          leaseExpiresAt: now,
        },
      });
      if (claimed.count === 0) throw new LeaseLostError();
    });
  }


  private async finalizeExistingOrderUnreadable(
    current: OutboxTask,
    purchaseOrderId: string,
    reasonCode: 'STATUS_UNAVAILABLE' | 'EXTERNAL_REFERENCE_MISSING',
    message: string,
  ): Promise<void> {
    await this.raisePurchaseOrderAlert(
      current.tenantId,
      'purchase_order.external_unreadable',
      purchaseOrderId,
      message,
    );

    await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM purchase_orders WHERE id=${purchaseOrderId}::uuid FOR UPDATE`;
      await tx.purchaseOrderVerification.create({
        data: {
          tenantId: current.tenantId,
          purchaseOrderId,
          method: 'AUTO_QUERY',
          result: 'AMBIGUOUS',
          summary: message,
          details: {
            source: 'EXISTENCE_QUERY',
            recheckResult: 'UNREADABLE',
            reasonCode,
            checkedAt: new Date().toISOString(),
          },
        },
      });

      const now = new Date();
      const claimed = await tx.outboxTask.updateMany({
        where: {
          id: current.id,
          status: 'ENQUEUED',
          leaseVersion: current.leaseVersion,
          leaseToken: current.leaseToken,
          leaseExpiresAt: { gt: now },
        },
        data: {
          status: 'DEAD',
          lastError: message,
          processedAt: now,
          leaseExpiresAt: now,
        },
      });
      if (claimed.count === 0) throw new LeaseLostError();
    });
  }
  private async reevaluateAfterInventoryRefresh(
    tenantId: string,
    supplierProductId: string,
  ): Promise<{ reviewed: number; activated: number }> {
    const latestSnapshot = await this.prisma.inventorySnapshot.findFirst({
      where: { tenantId, supplierProductId },
      orderBy: { observedAt: 'desc' },
      select: { trustStatus: true },
    });
    if (latestSnapshot?.trustStatus !== 'TRUSTED') return { reviewed: 0, activated: 0 };

    const purchaseOrders = await this.prisma.purchaseOrder.findMany({
      where: {
        tenantId,
        status: PurchaseOrderStatus.MANUAL_REVIEW,
        items: { some: { supplierProductId } },
      },
      include: {
        order: true,
        items: { include: { orderItem: true } },
      },
    });

    let activated = 0;
    for (const po of purchaseOrders) {
      if (po.order.status !== 'PAID') continue;
      const activeOutbox = await this.prisma.outboxTask.count({
        where: {
          tenantId,
          idempotencyKey: po.id,
          topic: 'supplier.purchase_order.created',
          status: { in: ['PENDING', 'ENQUEUED'] },
        },
      });
      if (activeOutbox > 0) continue;

      let eligible = true;
      for (const item of po.items) {
        const snapshot = await this.prisma.inventorySnapshot.findFirst({
          where: { tenantId, supplierProductId: item.supplierProductId },
          orderBy: { observedAt: 'desc' },
          select: { quantity: true, trustStatus: true },
        });
        if (snapshot?.trustStatus !== 'TRUSTED' || snapshot.quantity < item.quantity) {
          eligible = false;
          break;
        }
        const mapping = await this.prisma.productMapping.findFirst({
          where: { skuId: item.orderItem.skuId, supplierProductId: item.supplierProductId },
        });
        if (!mapping) { eligible = false; break; }
        const orderItem = item.orderItem;
        const unitSale = orderItem.lineTotal.div(orderItem.quantity);
        if (mapping.maxPurchasePrice && item.costPrice.greaterThan(mapping.maxPurchasePrice)) eligible = false;
        if (mapping.minMarginRate && unitSale.greaterThan(0)) {
          const margin = unitSale.minus(item.costPrice).dividedBy(unitSale);
          if (margin.lessThan(mapping.minMarginRate)) eligible = false;
        }
      }
      if (!eligible) {
        await this.prisma.auditLog.create({
          data: {
            tenantId,
            action: 'purchase.reevaluation_blocked',
            resourceType: 'purchase_order',
            targetId: po.id,
            metadata: { source: 'INVENTORY_REFRESH' },
          },
        });
        continue;
      }

      const existence = decidePurchaseExistence(
        await this.suppliers.purchaseOrderExists(po.id),
      );
      if (existence.action === 'blocked') {
        await this.prisma.auditLog.create({
          data: {
            tenantId,
            action: 'purchase.reevaluation_blocked',
            resourceType: 'purchase_order',
            targetId: po.id,
            metadata: { source: 'INVENTORY_REFRESH', reason: existence.error, code: existence.code },
          },
        });
        continue;
      }

      if (existence.action === 'use_existing') {
        const record = existence.record;
        const reasonCode = !record.supplierOrderNumber
          ? 'EXTERNAL_REFERENCE_MISSING'
          : !record.status
            ? 'STATUS_UNAVAILABLE'
            : 'EXISTING_EXTERNAL_ORDER';
        await this.prisma.purchaseOrderVerification.create({
          data: {
            tenantId,
            purchaseOrderId: po.id,
            method: 'AUTO_QUERY',
            result: reasonCode === 'EXISTING_EXTERNAL_ORDER' ? 'RECEIVED' : 'AMBIGUOUS',
            summary: '库存刷新后重评估发现外部采购单',
            details: { source: 'INVENTORY_REFRESH', recheckResult: reasonCode === 'EXISTING_EXTERNAL_ORDER' ? 'EXISTING_EXTERNAL_ORDER' : 'UNREADABLE', reasonCode, externalStatus: record.status ?? null },
          },
        });
        await this.prisma.auditLog.create({
          data: {
            tenantId,
            action: 'purchase.reevaluation_existing_order',
            resourceType: 'purchase_order',
            targetId: po.id,
          },
        });
        continue;
      }

      await this.prisma.$transaction(async (tx) => {
        const { shortages } = await this.inventoryReservations.reserveForPurchaseOrder(tx, {
          tenantId,
          purchaseOrderId: po.id,
          reason: '库存刷新后重评估通过，创建本地库存预留',
          idempotencyKey: `${po.id}:inventory-refresh`,
        });
        if (shortages.length > 0) throw new Error(shortages.join('; '));

        this.states.assertPurchaseOrderTransition(PurchaseOrderStatus.MANUAL_REVIEW, PurchaseOrderStatus.PENDING_ACCEPTANCE);
        await tx.purchaseOrder.update({
          where: { id: po.id },
          data: { status: PurchaseOrderStatus.PENDING_ACCEPTANCE, statusReason: null },
        });
        await tx.outboxTask.create({
          data: {
            tenantId,
            topic: 'supplier.purchase_order.created',
            idempotencyKey: po.id,
            payload: {
              purchaseOrderId: po.id,
              idempotencyKey: po.id,
              supplierId: po.supplierId,
              currency: po.currency,
              items: po.items.map((item) => ({
                supplierProductId: item.supplierProductId,
                title: item.orderItem.titleSnapshot,
                quantity: item.quantity,
                costPrice: item.costPrice.toFixed(4),
              })),
            },
          },
        });
        this.states.assertOrderTransition('PAID', 'PROCESSING');
        await tx.order.update({ where: { id: po.orderId }, data: { status: 'PROCESSING' } });
        await tx.auditLog.create({
          data: {
            tenantId,
            action: 'purchase.reevaluation_activated',
            resourceType: 'purchase_order',
            targetId: po.id,
            metadata: { source: 'INVENTORY_REFRESH', checkedAt: new Date().toISOString() },
          },
        });
      });
      activated += 1;
    }

    return { reviewed: purchaseOrders.length, activated };
  }
  private async processReplacementRequired(current: OutboxTask): Promise<void> {
    const payload = current.payload as Prisma.JsonObject;
    const caseId = String(payload.afterSalesCaseId);
    const afterSalesCase = await this.prisma.afterSalesCase.findUnique({
      where: { id: caseId },
      include: {
        order: true,
        items: { include: { orderItem: true } },
      },
    });

    if (!afterSalesCase || afterSalesCase.tenantId !== current.tenantId) {
      await this.markDeadCurrent(current, '补发任务租户不一致或售后单不存在，已阻止执行');
      return;
    }
    if (afterSalesCase.status !== 'AWAITING_REPLACEMENT') {
      await this.completeCurrent(current);
      return;
    }

    const existing = await this.prisma.purchaseOrder.count({
      where: { tenantId: current.tenantId, afterSalesCaseId: afterSalesCase.id },
    });
    if (existing > 0) {
      await this.completeCurrent(current);
      return;
    }

    interface SelectedLine {
      afterSalesItemId: string;
      orderItemId: string;
      supplierProductId: string;
      supplierId: string;
      title: string;
      quantity: number;
      costPrice: Prisma.Decimal;
      lineCost: Prisma.Decimal;
    }

    const selected: SelectedLine[] = [];
    for (const item of afterSalesCase.items) {
      const mappings = await this.prisma.productMapping.findMany({
        where: { tenantId: current.tenantId, skuId: item.orderItem.skuId, isEnabled: true },
        orderBy: { priority: 'asc' },
        include: {
          supplierProduct: { include: { supplier: true } },
        },
      });

      let chosen: SelectedLine | null = null;
      for (const mapping of mappings) {
        const product = mapping.supplierProduct;
        const supplier = product.supplier;
        const capability = this.suppliers.describeCapabilities().createPurchaseOrder;
        if (!supplier || supplier.status !== 'ACTIVE' || !product.isActive || capability.status !== 'supported') continue;

        const snapshot = await this.prisma.inventorySnapshot.findFirst({
          where: { tenantId: current.tenantId, supplierProductId: product.id },
          orderBy: { observedAt: 'desc' },
          select: { quantity: true, trustStatus: true },
        });
        if (snapshot?.trustStatus !== 'TRUSTED') continue;

        const available = await this.inventoryReservations.availableQuantity(
          this.prisma,
          current.tenantId,
          product.id,
        );
        if (available === null || available < item.quantity) continue;
        if (mapping.maxPurchasePrice && product.costPrice.greaterThan(mapping.maxPurchasePrice)) continue;

        const unitSale = item.orderItem.lineTotal.div(item.orderItem.quantity);
        if (mapping.minMarginRate && unitSale.greaterThan(0)) {
          const margin = unitSale.minus(product.costPrice).dividedBy(unitSale);
          if (margin.lessThan(mapping.minMarginRate)) continue;
        }

        chosen = {
          afterSalesItemId: item.id,
          orderItemId: item.orderItemId,
          supplierProductId: product.id,
          supplierId: product.supplierId,
          title: item.orderItem.titleSnapshot,
          quantity: item.quantity,
          costPrice: product.costPrice,
          lineCost: product.costPrice.mul(item.quantity),
        };
        break;
      }

      if (!chosen) {
        await this.prisma.$transaction(async (tx) => {
          await tx.afterSalesCase.update({
            where: { id: afterSalesCase.id },
            data: { status: 'MANUAL_REVIEW' },
          });
          await tx.auditLog.create({
            data: {
              tenantId: current.tenantId,
              action: 'after_sales.replacement_manual',
              resourceType: 'after_sales_case',
              targetId: afterSalesCase.id,
              metadata: { orderItemId: item.orderItemId },
            },
          });
          await this.completeCurrentInTransaction(tx, current);
        });
        return;
      }
      selected.push(chosen);
    }

    const groups = new Map<string, SelectedLine[]>();
    for (const line of selected) {
      const lines = groups.get(line.supplierId) ?? [];
      lines.push(line);
      groups.set(line.supplierId, lines);
    }

    await this.prisma.$transaction(async (tx) => {
      for (const [supplierId, lines] of groups) {
        const totalCost = lines.reduce(
          (sum, line) => sum.plus(line.lineCost),
          new Prisma.Decimal(0),
        );
        const replacement = await tx.purchaseOrder.create({
          data: {
            tenantId: current.tenantId,
            orderId: afterSalesCase.orderId,
            supplierId,
            status: PurchaseOrderStatus.PENDING_ACCEPTANCE,
            currency: afterSalesCase.currency,
            totalCost,
            isReplacement: true,
            afterSalesCaseId: afterSalesCase.id,
          },
        });

        for (const line of lines) {
          await tx.purchaseOrderItem.create({
            data: {
              tenantId: current.tenantId,
              purchaseOrderId: replacement.id,
              orderItemId: line.orderItemId,
              supplierProductId: line.supplierProductId,
              quantity: line.quantity,
              costPrice: line.costPrice,
              currency: afterSalesCase.currency,
              lineCost: line.lineCost,
            },
          });
        }

        const { shortages } = await this.inventoryReservations.reserveForPurchaseOrder(tx, {
          tenantId: current.tenantId,
          purchaseOrderId: replacement.id,
          reason: '换货补发库存预留',
          idempotencyKey: `${replacement.id}:replacement`,
        });
        if (shortages.length > 0) throw new Error(shortages.join('; '));

        await tx.outboxTask.create({
          data: {
            tenantId: current.tenantId,
            topic: 'supplier.purchase_order.created',
            idempotencyKey: replacement.id,
            payload: {
              purchaseOrderId: replacement.id,
              idempotencyKey: replacement.id,
              supplierId,
              currency: afterSalesCase.currency,
              isReplacement: true,
              afterSalesCaseId: afterSalesCase.id,
              items: lines.map((line) => ({
                supplierProductId: line.supplierProductId,
                title: line.title,
                quantity: line.quantity,
                costPrice: line.costPrice.toFixed(4),
              })),
            },
          },
        });

        await tx.auditLog.create({
          data: {
            tenantId: current.tenantId,
            action: 'after_sales.replacement_purchase_created',
            resourceType: 'after_sales_case',
            targetId: afterSalesCase.id,
            metadata: { replacementPurchaseOrderId: replacement.id, supplierId },
          },
        });
      }

      await this.completeCurrentInTransaction(tx, current);
    });
  }

  /**
   * 通用 Outbox 采购路径的 1688 模式解析（第四十三阶段）。
   *
   * mode 的唯一权威来源是已持久化的 AlibabaPurchaseAttempt：它在采购发起时由成功的
   * 1688 订单预览确定并落库，Outbox 执行/重试/接管时只读取该记录，绝不依据前端参数、
   * 商品当前配置或默认值重新推断。不存在采购尝试的普通供应商采购返回 null，继续走
   * Mock 通用连接器，且不强制 mode（GENERAL/FENXIAO 强制校验仅限 1688 桥接路径）。
   *
   * 任何归属、模式或预览不一致都失败关闭：记录审计并抛出不可重试的 INVALID_REQUEST，
   * 由既有死信逻辑终结任务，不发出桥接 HTTP 请求，也不伪装成 unknown。
   */
  private async resolveAlibabaPurchaseRoute(
    current: OutboxTask,
    po: { id: string; tenantId: string; supplierId: string },
    payload: Prisma.JsonObject,
  ): Promise<{
    mode: RemotePurchaseMode;
    routedStoreId: string;
    fenxiaoRelationship?: FenxiaoRelationship;
  } | null> {
    const attempt = await this.prisma.alibabaPurchaseAttempt.findUnique({
      where: { purchaseOrderId: po.id },
    });
    if (!attempt) return null;

    const block = async (message: string): Promise<never> => {
      await this.raisePurchaseOrderAlert(
        current.tenantId,
        'purchase_order.mode_route_blocked',
        po.id,
        message,
      );
      throw ConnectorError.invalidRequest(message);
    };

    if (attempt.tenantId !== current.tenantId || attempt.tenantId !== po.tenantId) {
      return block('1688 采购尝试租户归属与采购任务不一致，已阻止执行');
    }
    if (attempt.mode !== AlibabaPurchaseMode.GENERAL && attempt.mode !== AlibabaPurchaseMode.FENXIAO) {
      return block('采购模式缺失或不合法，仅支持 GENERAL/FENXIAO');
    }
    // 任务载荷若显式携带 mode，必须与持久化尝试一致，防止任务数据被篡改后静默更换模式。
    const payloadMode = payload.mode === undefined || payload.mode === null ? null : String(payload.mode);
    if (payloadMode && payloadMode !== attempt.mode) {
      return block('采购任务声明的模式与持久化采购尝试不一致，已阻止执行');
    }

    // 预览是采购模式的原始权威记录：attempt.mode 在创建时即取自 preview.mode，
    // 两者背离说明历史数据被篡改，必须阻断而不是采用任一值。
    const preview = await this.prisma.alibabaOrderPreview.findUnique({
      where: { id: attempt.previewId },
    });
    if (
      !preview
      || preview.tenantId !== current.tenantId
      || preview.status !== 'SUCCESS'
      || preview.mode !== attempt.mode
    ) {
      return block('采购尝试关联的订单预览缺失、状态异常或模式不一致，已阻止执行');
    }

    // 第四十四阶段：执行期只校验冻结的账号/商店路由快照，绝不重新选号。
    // 账号被撤销/过期、商店作用域变化或历史数据缺少快照时，失败关闭转不可重试死信。
    let route;
    try {
      route = await this.accountRouter.verifySnapshot({
        tenantId: current.tenantId,
        integrationAccountId: attempt.integrationAccountId,
        routedStoreId: attempt.routedStoreId,
      });
    } catch (error) {
      if (error instanceof AlibabaAccountRouteException) {
        return block(`1688 账号路由快照校验失败（${error.errorCode}）：${error.message}`);
      }
      throw error;
    }

    const resolved: {
      mode: RemotePurchaseMode;
      routedStoreId: string;
      fenxiaoRelationship?: FenxiaoRelationship;
    } = {
      mode: attempt.mode,
      routedStoreId: route.storeId,
    };
    if (attempt.mode === AlibabaPurchaseMode.FENXIAO) {
      // 代销资格只承认成功预览 resultSnapshot 中冻结的证据，不从当前商品/供应商配置重新推断。
      const snapshot = preview.resultSnapshot as unknown;
      const evidence = this.readFenxiaoEvidence(snapshot);
      if (!evidence) {
        return block('FENXIAO 采购预览缺少可验证的代销关系凭证，已阻止建单');
      }
      if (evidence.qualification === 'UNVERIFIED') {
        return block('FENXIAO 代销关系资格为未验证（UNVERIFIED），禁止采购建单');
      }
      resolved.fenxiaoRelationship = {
        active: true,
        supplierId: po.supplierId,
        qualification: evidence.qualification,
        evidenceSource: evidence.evidenceSource,
        verifiedAt: evidence.verifiedAt ?? null,
      };
    }
    return resolved;
  }

  /**
   * 从预览结果快照中提取并校验代销关系证据。
   * 仅接受三态枚举；结构缺失、active 非真或资格无法识别时返回 null 由调用方失败关闭。
   */
  private readFenxiaoEvidence(
    snapshot: unknown,
  ): { qualification: FenxiaoQualificationState; evidenceSource?: string; verifiedAt?: string | null } | null {
    if (!snapshot || typeof snapshot !== 'object') return null;
    const relationship = (snapshot as Record<string, unknown>).fenxiaoRelationship;
    if (!relationship || typeof relationship !== 'object') return null;
    const record = relationship as Record<string, unknown>;
    if (record.active !== true) return null;
    const qualification = record.qualification;
    if (
      qualification !== 'MOCK_TEST'
      && qualification !== 'UNVERIFIED'
      && qualification !== 'OFFICIAL_VERIFIED'
    ) {
      return null;
    }
    return {
      qualification,
      evidenceSource: typeof record.evidenceSource === 'string' ? record.evidenceSource : undefined,
      verifiedAt:
        typeof record.verifiedAt === 'string' || record.verifiedAt === null
          ? (record.verifiedAt as string | null)
          : null,
    };
  }

  async process(outboxId: string): Promise<void> {
    const current = await this.acquireLease(outboxId);
    if (!current) return;

    try {
      if (current.topic === 'alibaba.purchase_order.created') {
        await this.alibabaProcurement.processExistingTask(current);
        return;
      }
      if (current.topic === 'after_sales.replacement_required') {
        await this.processReplacementRequired(current);
        return;
      }
      if (current.topic === 'inventory.sync') {
        const payload = current.payload as Prisma.JsonObject;
        const supplierProductId = String(payload.supplierProductId);

        try {
          const remote = await this.executeWithLeaseRenewal(current, () => this.catalog.fetchInventory(supplierProductId));
          const ageMs = Date.now() - new Date(remote.observedAt).getTime();
          const trustStatus = ageMs > 4 * 60 * 60 * 1000 ? 'STALE' : 'TRUSTED';

          await this.prisma.inventorySnapshot.create({
            data: {
              tenantId: current.tenantId,
              supplierProductId,
              quantity: remote.quantity,
              trustStatus,
              source: 'supplier_sync',
              observedAt: new Date(remote.observedAt),
            },
          });

          const product = await this.prisma.supplierProduct.findUniqueOrThrow({
            where: { id: supplierProductId },
          });
          const remoteProduct = await this.executeWithLeaseRenewal(current, () => this.catalog.fetchProduct(supplierProductId));
          const remoteCost = new Prisma.Decimal(remoteProduct.costPrice);
          if (!remoteCost.equals(product.costPrice)) {
            await this.prisma.$transaction([
              this.prisma.priceHistory.create({
                data: {
                  tenantId: current.tenantId,
                  supplierProductId,
                  oldPrice: product.costPrice,
                  newPrice: remoteCost,
                  currency: product.currency,
                  source: 'supplier_sync',
                },
              }),
              this.prisma.supplierProduct.update({
                where: { id: supplierProductId },
                data: { costPrice: remoteCost },
              }),
            ]);
          }

          const mapping = await this.prisma.productMapping.findFirst({
            where: { supplierProductId },
            orderBy: { priority: 'asc' },
          });
          if (
            mapping?.safetyStock !== null &&
            mapping?.safetyStock !== undefined &&
            remote.quantity < mapping.safetyStock
          ) {
            await this.raiseAlert(
              current.tenantId,
              'inventory.below_safety_stock',
              supplierProductId,
              `当前库存 ${remote.quantity} 低于安全库存 ${mapping.safetyStock}`,
            );
          }

          await this.completeCurrent(current);
          try {
            await this.reevaluateAfterInventoryRefresh(current.tenantId, supplierProductId);
          } catch (reevaluationError) {
            await this.prisma.auditLog.create({
              data: {
                tenantId: current.tenantId,
                action: 'purchase.reevaluation_failed',
                resourceType: 'supplier_product',
                targetId: supplierProductId,
                metadata: {
                  source: 'INVENTORY_REFRESH',
                  error: reevaluationError instanceof Error ? reevaluationError.message : String(reevaluationError),
                  checkedAt: new Date().toISOString(),
                },
              },
            });
          }
        } catch (error) {
          const message = error instanceof Error ? error.message : String(error);
          const fatal = error instanceof ConnectorError && !error.retryable;
          if (fatal) {
            if (await this.markDeadCurrent(current, message)) {
              await this.raiseAlert(current.tenantId, 'inventory.sync_dead', supplierProductId, message);
            }
          } else {
            await this.scheduleRetryCurrent(current, message);
          }
        }
        return;
      }

      if (current.topic === 'supplier.purchase_order.cancel') {
        const payload = current.payload as Prisma.JsonObject;
        const purchaseOrderId = String(payload.purchaseOrderId);
        const po = await this.prisma.purchaseOrder.findUnique({
          where: { id: purchaseOrderId },
          include: { order: true },
        });
        if (!po) {
          await this.markDeadCurrent(current, '采购单不存在，无法执行取消');
          return;
        }
        if (po.tenantId !== current.tenantId) {
          await this.markDeadCurrent(current, '采购取消任务租户不一致，已阻止执行');
          return;
        }

        if (po.status === 'CANCELLED') {
          await this.completeCurrent(current);
          return;
        }

        if (po.status === 'SHIPPED' || po.status === 'RECEIVED') {
          const message = '采购单已发货或已收货，供应商取消请求已过期';
          await this.raisePurchaseOrderAlert(
            current.tenantId,
            'purchase_order.cancel.manual',
            po.id,
            message,
          );
          await this.markDeadCurrent(current, message);
          return;
        }

        if (!po.supplierOrderNumber) {
          const creationTask = await this.prisma.outboxTask.findFirst({
            where: {
              tenantId: current.tenantId,
              topic: 'supplier.purchase_order.created',
              idempotencyKey: po.id,
            },
          });
          if (creationTask?.status === 'PENDING' || creationTask?.status === 'ENQUEUED') {
            await this.scheduleRetryCurrent(current, '等待供应商采购创建任务完成后再取消');
            return;
          }
          const message = '缺少供应商采购单号，无法核实外部采购单，需人工处理';
          await this.raisePurchaseOrderAlert(current.tenantId, 'purchase_order.cancel.manual', po.id, message);
          await this.markDeadCurrent(current, message);
          return;
        }

        this.assertLeaseCurrent(current);
        const result = await this.executeWithLeaseRenewal(current, () => this.suppliers.cancelPurchaseOrder({
          idempotencyKey: po.id,
          reason: String(payload.reason ?? '商家申请取消采购单'),
        }));

        if (result.status === 'supported') {
          await this.prisma.$transaction(async (tx) => {
            const latest = await tx.purchaseOrder.findUniqueOrThrow({
              where: { id: po.id },
            });
            this.states.assertPurchaseOrderTransition(latest.status, 'CANCELLED');
            await tx.purchaseOrder.update({
              where: { id: po.id },
              data: {
                status: 'CANCELLED',
                statusReason: String(payload.reason ?? '供应商确认取消采购单'),
              },
            });
            await this.inventoryReservations.releaseForPurchaseOrder(tx, {
              tenantId: current.tenantId,
              purchaseOrderId: po.id,
              reason: String(payload.reason ?? '供应商确认取消采购单'),
              idempotencyKey: `${po.id}:cancel-confirmed`,
            });
            await this.syncOrderStatusInTransaction(tx, po.orderId);
            await this.completeCurrentInTransaction(tx, current);
          });
          return;
        }

        const retryable =
          result.status === 'failed' && result.retryable;
        const message =
          result.error ?? '供应商取消失败，需要人工处理';
        if (retryable) {
          await this.scheduleRetryCurrent(current, message);
        } else {
          const action =
            result.status === 'unsupported' || result.status === 'requires_manual'
              ? 'purchase_order.cancel.manual'
              : result.code === 'CANCEL_REJECTED'
                ? 'purchase_order.cancel_rejected'
                : result.code === 'UNKNOWN'
                  ? 'purchase_order.cancel_unknown'
                  : 'purchase_order.cancel_dead';
          await this.finalizeCancellationOutcome(current, po, action, message);
        }
        return;
      }

      if (current.topic === 'woocommerce.shipment.created') {
        const payload = current.payload as Prisma.JsonObject;
        const po = await this.prisma.purchaseOrder.findUnique({
          where: { id: String(payload.purchaseOrderId) },
          include: { order: { include: { store: true } } },
        });
        if (!po || po.tenantId !== current.tenantId) {
          await this.markDeadCurrent(current, '物流回写任务租户不一致或采购单不存在，已阻止执行');
          return;
        }
        const settings = (po.order.store.settings ?? {}) as { siteUrl?: string };
        const siteUrl = settings.siteUrl;
        if (!siteUrl) throw new Error('商城未上报站点地址，无法回写物流');

        const callbackBody = JSON.stringify({
          externalOrderId: po.order.externalOrderId,
          carrier: payload.carrier,
          trackingNumber: payload.trackingNumber,
        });
        const signature = `sha256=${createHmac(
          'sha256',
          po.order.store.webhookSecret ?? '',
        )
          .update(callbackBody)
          .digest('hex')}`;
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 10000);
        try {
          const response = await fetch(
            `${siteUrl}/wp-json/supplybridge/v1/shipment`,
            {
              method: 'POST',
              headers: {
                'Content-Type': 'application/json',
                'X-SupplyBridge-Signature': signature,
              },
              body: callbackBody,
              signal: controller.signal,
            },
          );
          if (!response.ok) throw new Error(`WooCommerce 回调失败 HTTP ${response.status}`);
        } finally {
          clearTimeout(timer);
        }

        await this.completeCurrent(current);
        return;
      }

      if (current.topic === 'woocommerce.after_sales.updated') {
        const payload = current.payload as Prisma.JsonObject;
        const caseId = String(payload.afterSalesCaseId);
        const record = await this.prisma.afterSalesCase.findUnique({
          where: { id: caseId },
          include: {
            order: { include: { store: true } },
            items: { include: { orderItem: { include: { sku: true } } } },
            shipments: true,
          },
        });
        if (!record || record.tenantId !== current.tenantId) {
          await this.markDeadCurrent(current, '售后同步任务租户不一致或售后单不存在，已阻止执行');
          return;
        }
        const store = record.order.store;
        const settings = (store.settings ?? {}) as { siteUrl?: string };
        if (!settings.siteUrl) throw new Error('商城未上报站点地址，无法同步售后');
        const callbackBody = JSON.stringify({
          afterSalesCaseId: record.id,
          externalOrderId: record.order.externalOrderId,
          type: record.type,
          status: record.status,
          event: String(payload.event),
          refundAmount: record.refundAmount?.toFixed(2) ?? null,
          items: record.items.map((item) => ({
            id: item.id,
            orderItemId: item.orderItemId,
            sku: item.orderItem.sku.externalSku,
            quantity: item.quantity,
            refundAmount: item.refundAmount.toFixed(2),
            responsibility: item.responsibility,
          })),
          shipments: record.shipments.map((shipment) => ({
            direction: shipment.direction,
            carrier: shipment.carrier,
            trackingNumber: shipment.trackingNumber,
            status: shipment.status,
          })),
        });
        const signature = `sha256=${createHmac('sha256', store.webhookSecret ?? '').update(callbackBody).digest('hex')}`;
        const response = await this.executeWithLeaseRenewal(current, async () => {
          const controller = new AbortController();
          const timer = setTimeout(() => controller.abort(), 10000);
          try {
            return await fetch(`${settings.siteUrl}/wp-json/supplybridge/v1/after-sales`, {
              method: 'POST',
              headers: { 'Content-Type': 'application/json', 'X-SupplyBridge-Signature': signature },
              body: callbackBody,
              signal: controller.signal,
            });
          } finally {
            clearTimeout(timer);
          }
        });
        if (!response.ok) throw new Error(`WooCommerce 售后同步失败 HTTP ${response.status}`);
        const remoteResult = (await response.json()) as { refundId?: string; status?: string };
        await this.prisma.$transaction(async (tx) => {
          await tx.afterSalesCase.update({
            where: { id: record.id },
            data: {
              woocommerceSyncStatus: remoteResult.status ?? 'SYNCED',
              woocommerceRefundId: remoteResult.refundId ?? null,
              woocommerceSyncError: null,
            },
          });
          await this.completeCurrentInTransaction(tx, current);
        });
        return;
      }

      if (current.topic !== 'supplier.purchase_order.created') {
        throw new Error(`未知任务类型：${current.topic}`);
      }

      const payload = current.payload as Prisma.JsonObject;
      const idempotencyKey = String(payload.idempotencyKey);
      const purchaseOrderId = String(payload.purchaseOrderId);
      let po = await this.prisma.purchaseOrder.findUnique({
        where: { id: purchaseOrderId },
        include: {
          order: true,
          items: { include: { supplierProduct: { select: { title: true } } } },
        },
      });
      if (!po) {
        await this.markDeadCurrent(current, '采购单不存在，无法创建供应商采购单');
        return;
      }
      if (po.tenantId !== current.tenantId || idempotencyKey !== po.id) {
        await this.markDeadCurrent(current, '采购任务标识、租户或幂等键不一致，已阻止执行');
        return;
      }
      if (po.status === 'CANCELLED' || po.order.status === 'CANCELLED') {
        await this.completeCurrent(current);
        return;
      }

      // 1688 采购尝试存在时切换到桥接路由：mode/代销关系凭证全部来自持久化尝试与成功预览；
      // 无尝试的普通供应商采购保持 Mock 通用连接器原样，不附加也不强制 mode。
      const alibabaRoute = await this.resolveAlibabaPurchaseRoute(current, po, payload);

      this.assertLeaseCurrent(current);
      const existenceDecision = decidePurchaseExistence(
        await this.executeWithLeaseRenewal(current, () => (
          alibabaRoute
            ? this.alibabaBridge.purchaseOrderExists(idempotencyKey, { tenantId: po.tenantId })
            : this.suppliers.purchaseOrderExists(idempotencyKey)
        )),
      );
      if (existenceDecision.action === 'blocked') {
        throw new ConnectorError(
          existenceDecision.error,
          existenceDecision.code as never,
          existenceDecision.retryable,
        );
      }

      let external;
      let source: 'exists' | 'created' = 'exists';
      if (existenceDecision.action === 'use_existing') {
        const record = existenceDecision.record;
        if (!record.supplierOrderNumber) {
          const message = '外部采购单存在，但供应商未返回外部采购单号，需人工处理';
          await this.finalizeExistingOrderUnreadable(
            current,
            po.id,
            'EXTERNAL_REFERENCE_MISSING',
            message,
          );
          return;
        }
        if (!record.status) {
          const message = '外部采购单存在，但供应商未返回当前采购状态，需人工处理';
          await this.finalizeExistingOrderUnreadable(
            current,
            po.id,
            'STATUS_UNAVAILABLE',
            message,
          );
          return;
        }
        if (!['RECEIVED', 'ACCEPTED', 'REJECTED', 'CANCELLED', 'SHIPPED'].includes(record.status)) {
          throw new ConnectorError(`供应商返回无法识别的采购状态：${record.status}`, 'UNKNOWN', false);
        }
        external = {
          supplierOrderNumber: record.supplierOrderNumber,
          status: record.status,
          createdAt: record.checkedAt,
        };
      } else {
        source = 'created';
        if (current.externalCallStartedAt) {
          const recheckAfter = new Date(
            current.externalCallStartedAt.getTime()
              + OutboxProcessor.NOT_FOUND_RECHECK_DELAY_MS,
          );
          const now = new Date();
          if (now < recheckAfter) {
            const scheduled = await this.scheduleRetryCurrentAt(
              current,
              recheckAfter,
              '供应商曾返回不明确结果，等待状态传播延迟后复核 NOT_FOUND',
            );
            if (!scheduled) throw new LeaseLostError();
            return;
          }
        }
        if (!await this.markCreateCallStarted(current)) {
          throw new Error('取消或租约变化已阻止供应商采购创建请求');
        }
        const createInput: CreateSupplierOrderInput = {
          idempotencyKey,
          tenantId: po.tenantId,
          purchaseOrderId: po.id,
          supplierId: po.supplierId,
          currency: po.currency,
          items: po.items.map((item) => ({
            supplierProductId: item.supplierProductId,
            title: item.supplierProduct.title,
            quantity: item.quantity,
            costPrice: item.costPrice.toString(),
          })),
          // 仅 1688 桥接路由注入 mode；通用 Mock 连接器不强制该字段，保持原有行为。
          ...(alibabaRoute
            ? {
                mode: alibabaRoute.mode,
                routedStoreId: alibabaRoute.routedStoreId,
                ...(alibabaRoute.fenxiaoRelationship
                  ? { fenxiaoRelationship: alibabaRoute.fenxiaoRelationship }
                  : {}),
              }
            : {}),
        };
        this.assertLeaseCurrent(current);
        const created = await this.executeWithLeaseRenewal(current, () => (
          alibabaRoute
            ? this.alibabaBridge.createPurchaseOrder(createInput)
            : this.suppliers.createPurchaseOrder(createInput)
        ));
        if (created.status !== 'supported') {
          if (created.status === 'failed' || created.status === 'unsupported') {
            await this.markCreateCallCompleted(current);
          }
          throw new ConnectorError(
            created.error,
            created.code as never,
            created.status === 'failed' ? created.retryable : false,
          );
        }
        await this.markCreateCallCompleted(current);
        external = created.data;
      }

      const currentPo = await this.prisma.purchaseOrder.findUnique({
        where: { id: purchaseOrderId },
        include: { order: true },
      });
      if (!currentPo || currentPo.status === 'CANCELLED' || currentPo.order.status === 'CANCELLED') {
        const message = `外部采购单 ${external.supplierOrderNumber} 可能已创建，但本地订单已取消，需人工核实并取消`;
        if (currentPo) {
          await this.raisePurchaseOrderAlert(
            current.tenantId,
            'purchase_order.external_created_after_cancel',
            po.id,
            message,
          );
        }
        await this.markDeadCurrent(current, message);
        return;
      }

      await this.prisma.$transaction(async (tx) => {
        await tx.$queryRaw`SELECT id FROM purchase_orders WHERE id=${purchaseOrderId}::uuid FOR UPDATE`;
        const beforePo = await tx.purchaseOrder.findUniqueOrThrow({ where: { id: purchaseOrderId } });
        const mapped = this.mapExternalPurchaseStatus(external.status);
        this.states.assertPurchaseOrderTransition(beforePo.status, mapped.purchaseStatus);

        await tx.purchaseOrder.update({
          where: { id: purchaseOrderId },
          data: {
            status: mapped.purchaseStatus,
            supplierOrderNumber: external.supplierOrderNumber,
            verificationResult: mapped.verificationResult,
            lastVerifiedAt: new Date(),
            lastVerificationError: null,
            requiresManualVerification: false,
            safeToResubmit: false,
            statusReason: null,
            ...(mapped.verificationResult === 'ACCEPTED'
              ? { acceptedAt: beforePo.acceptedAt ?? new Date() }
              : {}),
            ...(mapped.purchaseStatus === 'SHIPPED'
              ? { shippedAt: beforePo.shippedAt ?? new Date() }
              : {}),
          },
        });

        const latestVerification = await tx.purchaseOrderVerification.findFirst({
          where: { tenantId: current.tenantId, purchaseOrderId },
          orderBy: PURCHASE_VERIFICATION_ORDER,
        });
        const latestDetails = (latestVerification?.details ?? null) as null | { externalStatus?: string };
        const verificationUnchanged = latestVerification
          && latestVerification.result === mapped.verificationResult
          && latestVerification.supplierOrderNumber === external.supplierOrderNumber
          && latestDetails?.externalStatus === external.status;
        if (!verificationUnchanged) {
          await tx.purchaseOrderVerification.create({
            data: {
              tenantId: current.tenantId,
              purchaseOrderId,
              method: 'AUTO_QUERY',
              result: mapped.verificationResult,
              summary: source === 'exists'
                ? `权威查询确认外部采购单状态：${external.status}`
                : `创建后外部采购单状态：${external.status}`,
              details: {
                source,
                supplierOrderNumber: external.supplierOrderNumber,
                externalStatus: external.status,
              },
              supplierOrderNumber: external.supplierOrderNumber,
            },
          });
        }

        await this.inventoryReservations.markSubmittedForPurchaseOrder(tx, {
          tenantId: current.tenantId,
          purchaseOrderId,
          reason: '供应商采购请求已受理',
          idempotencyKey: `${purchaseOrderId}:submitted`,
        });
        if (external.status === 'ACCEPTED' || external.status === 'SHIPPED') {
          await this.inventoryReservations.confirmForPurchaseOrder(tx, {
            tenantId: current.tenantId,
            purchaseOrderId,
            reason: `供应商采购状态：${external.status}`,
            idempotencyKey: `${purchaseOrderId}:accepted`,
          });
        }
        if (external.status === 'REJECTED' || external.status === 'CANCELLED') {
          await this.inventoryReservations.releaseForPurchaseOrder(tx, {
            tenantId: current.tenantId,
            purchaseOrderId,
            reason: `供应商采购状态：${external.status}`,
            idempotencyKey: `${purchaseOrderId}:${external.status.toLowerCase()}`,
          });
        }
        await this.syncOrderStatusInTransaction(tx, beforePo.orderId);
        await this.completeCurrentInTransaction(tx, current);
      });

    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      const isTimeout = error instanceof SupplierTimeoutError;
      const connectorFatal = error instanceof ConnectorError
        && !error.retryable
        && error.code !== 'UNKNOWN';
      const dead = current.attempts >= current.maxAttempts || connectorFatal;
      if (dead) {
        const saved = await this.markDeadCurrent(current, message);
        if (saved && current.topic === 'supplier.purchase_order.created') {
          const payload = current.payload as Prisma.JsonObject;
          await this.raisePurchaseOrderAlert(
            current.tenantId,
            'purchase_order.creation_dead',
            String(payload.purchaseOrderId),
            message,
          );
        }
      } else {
        await this.scheduleRetryCurrent(current, message);
      }
      if (!isTimeout && !(error instanceof ConnectorError && error.code === 'TIMEOUT')) throw error;
    }
  }
}

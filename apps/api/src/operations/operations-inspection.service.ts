// SupplyBridge (c) 2026 www.djkz.top | 开发者: 微信 XTZDDJ / QQ 248197309 / admin@djkz.top
import { Injectable } from '@nestjs/common';
import {
  InventoryIssueStatus,
  InventoryIssueType,
  OrderStatus,
  OutboxStatus,
  Prisma,
  PurchaseOrderStatus,
} from '@prisma/client';
import { FulfillmentStateService } from '../fulfillment/state-machine';
import { SupplierConnectorRouter } from '../connectors/supplier-connector.router';
import { PrismaService } from '../prisma/prisma.service';
import type { AccessTokenPayload } from '../auth/auth.types';
import { OutboxRecoveryService } from '../queues/outbox-recovery.service';

const DEFAULT_AGED_MS = 24 * 60 * 60 * 1000;
const INVENTORY_DISCREPANCY_TYPES = [
  InventoryIssueType.SNAPSHOT_QUANTITY_INVALID,
  InventoryIssueType.OVER_RESERVED,
  InventoryIssueType.RESERVATION_STATUS_MISMATCH,
  InventoryIssueType.MOVEMENT_LEDGER_MISMATCH,
];

@Injectable()
export class OperationsInspectionService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly states: FulfillmentStateService,
    private readonly mockConnector: SupplierConnectorRouter,
    private readonly outboxRecovery: OutboxRecoveryService,
  ) {}

  static agedMs(value?: string): number {
    const parsed = Number(value);
    return Number.isFinite(parsed) && parsed > 0 ? parsed : DEFAULT_AGED_MS;
  }

  private isSupplier(user: AccessTokenPayload): boolean {
    return user.role === 'SUPPLIER_USER';
  }

  private purchaseWhere(user: AccessTokenPayload): Prisma.PurchaseOrderWhereInput {
    return this.isSupplier(user) ? { supplierId: user.supplierId ?? '__none__' } : {};
  }

  private async purchaseIds(user: AccessTokenPayload): Promise<string[]> {
    if (!this.isSupplier(user)) return [];
    const rows = await this.prisma.purchaseOrder.findMany({
      where: { tenantId: user.tenantId, ...this.purchaseWhere(user) },
      select: { id: true },
    });
    return rows.map((row) => row.id);
  }

  private async issueWhere(user: AccessTokenPayload, ids: string[]): Promise<Prisma.InventoryReconciliationIssueWhereInput> {
    if (!this.isSupplier(user)) return {};
    const products = await this.prisma.supplierProduct.findMany({
      where: { tenantId: user.tenantId, supplierId: user.supplierId ?? '__none__' },
      select: { id: true },
    });
    return {
      OR: [
        { purchaseOrderId: { in: ids } },
        { supplierProductId: { in: products.map((product) => product.id) } },
      ],
    };
  }

  async inspect(user: AccessTokenPayload, agedMs = DEFAULT_AGED_MS) {
    const cutoff = new Date(Date.now() - agedMs);
    const supplierPoIds = await this.purchaseIds(user);
    const supplierProductRows = this.isSupplier(user)
      ? await this.prisma.supplierProduct.findMany({
          where: { tenantId: user.tenantId, supplierId: user.supplierId ?? '__none__' },
          select: { id: true },
        })
      : [];
    const supplierProductIds = supplierProductRows.map((row) => row.id);

    const longPendingPurchaseOrders = await this.prisma.purchaseOrder.findMany({
      where: {
        tenantId: user.tenantId,
        status: PurchaseOrderStatus.PENDING_ACCEPTANCE,
        updatedAt: { lte: cutoff },
        ...this.purchaseWhere(user),
      },
      select: {
        id: true,
        status: true,
        supplierOrderNumber: true,
        updatedAt: true,
        supplier: { select: { id: true, name: true, code: true } },
        order: { select: { id: true, orderNumber: true, externalOrderId: true, status: true } },
      },
      take: 100,
    });

    const overdueIssues = await this.prisma.inventoryReconciliationIssue.findMany({
      where: {
        tenantId: user.tenantId,
        status: { in: [InventoryIssueStatus.OPEN, InventoryIssueStatus.ACKNOWLEDGED] },
        lastSeenAt: { lte: cutoff },
        ...(await this.issueWhere(user, supplierPoIds)),
      },
      select: {
        id: true,
        type: true,
        severity: true,
        status: true,
        summary: true,
        lastSeenAt: true,
        orderId: true,
        purchaseOrderId: true,
      },
      take: 100,
    });

    const longOpenAlerts = await this.prisma.inventoryAlert.findMany({
      where: {
        tenantId: user.tenantId,
        status: 'OPEN',
        updatedAt: { lte: cutoff },
        ...(this.isSupplier(user)
          ? {
              OR: [
                { targetType: 'purchase_order', targetId: { in: supplierPoIds } },
                { targetType: 'supplier_product', targetId: { in: supplierProductIds } },
              ],
            }
          : {}),
      },
      take: 100,
    });

    const deadOutboxTasks = await this.prisma.outboxTask.findMany({
      where: {
        tenantId: user.tenantId,
        status: OutboxStatus.DEAD,
        ...(this.isSupplier(user) ? { idempotencyKey: { in: supplierPoIds } } : {}),
      },
      select: { id: true, topic: true, idempotencyKey: true, lastError: true, updatedAt: true },
      take: 100,
    });

    const authorizationFailures = await this.prisma.purchaseOrder.findMany({
      where: {
        tenantId: user.tenantId,
        lastVerificationError: { not: null },
        verificationResult: 'AMBIGUOUS',
        ...this.purchaseWhere(user),
      },
      select: { id: true, status: true, lastVerificationError: true, lastVerifiedAt: true },
      take: 100,
    });

    const inventoryDiscrepancies = await this.prisma.inventoryReconciliationIssue.findMany({
      where: {
        tenantId: user.tenantId,
        status: { in: [InventoryIssueStatus.OPEN, InventoryIssueStatus.ACKNOWLEDGED] },
        type: { in: INVENTORY_DISCREPANCY_TYPES },
        ...(await this.issueWhere(user, supplierPoIds)),
      },
      select: { id: true, type: true, severity: true, status: true, summary: true, purchaseOrderId: true },
      take: 100,
    });

    const orphanOutboxTasks = await this.outboxRecovery.inspectEnqueued(user);
    const purchaseOrderStatusMismatches = await this.findStatusMismatches(user);
    const connectorConnection = await this.mockConnector.testConnection({
      tenantId: user.tenantId,
      supplierId: this.isSupplier(user) ? (user.supplierId ?? '__none__') : 'mock-supplier',
    });
    const issuesMissingPurchaseLink = await this.prisma.inventoryReconciliationIssue.findMany({
      where: {
        tenantId: user.tenantId,
        purchaseOrderId: null,
        type: {
          in: [
            InventoryIssueType.AGED_UNCONFIRMED_PURCHASE,
            InventoryIssueType.AMBIGUOUS_EXTERNAL_PURCHASE,
          ],
        },
        ...(await this.issueWhere(user, supplierPoIds)),
      },
      select: { id: true, type: true, summary: true, detectedAt: true },
      take: 100,
    });

    return {
      readOnly: true,
      generatedAt: new Date(),
      agedMs,
      checks: {
        longPendingPurchaseOrders,
        overdueIssues,
        longOpenAlerts,
        deadOutboxTasks,
        orphanOutboxTasks: orphanOutboxTasks.records,
        authorizationFailures,
        inventoryDiscrepancies,
        purchaseOrderStatusMismatches,
        issuesMissingPurchaseLink,
        connectorCapabilityReport: {
          connector: 'MockSupplierConnector',
          ...this.mockConnector.describeCapabilities(),
        },
        connectorAvailability: {
          connector: 'MockSupplierConnector',
          available: connectorConnection.status === 'supported',
          ...connectorConnection,
        },
      },
    };
  }

  async summary(user: AccessTokenPayload, agedMs = DEFAULT_AGED_MS) {
    const result = await this.inspect(user, agedMs);
    const checks = result.checks;
    return {
      generatedAt: result.generatedAt,
      agedMs,
      longPendingPurchases: checks.longPendingPurchaseOrders.length,
      overdueOpenIssues: checks.overdueIssues.length,
      longOpenAlerts: checks.longOpenAlerts.length,
      deadOutboxTasks: checks.deadOutboxTasks.length,
      authorizationFailures: checks.authorizationFailures.length,
      inventoryDiscrepancies: checks.inventoryDiscrepancies.length,
      purchaseOrderStatusMismatches: checks.purchaseOrderStatusMismatches.length,
      issuesMissingPurchaseLink: checks.issuesMissingPurchaseLink.length,
      orphanOutboxTasks: checks.orphanOutboxTasks.length,
    };
  }


  outboxOrphans(user: AccessTokenPayload) {
    return this.outboxRecovery.inspectEnqueued(user);
  }

  recoverOutbox(user: AccessTokenPayload, outboxId: string) {
    return this.outboxRecovery.recover(user, outboxId);
  }

  deadLetters(user: AccessTokenPayload) {
    return this.outboxRecovery.listDead(user);
  }

  replayDeadLetter(user: AccessTokenPayload, outboxId: string) {
    return this.outboxRecovery.replayDead(user, outboxId);
  }
  private async findStatusMismatches(user: AccessTokenPayload) {
    const orders = await this.prisma.order.findMany({
      where: { tenantId: user.tenantId },
      include: {
        purchaseOrders: {
          where: this.isSupplier(user) ? { supplierId: user.supplierId ?? '__none__' } : undefined,
          select: { status: true },
        },
      },
      take: 100,
    });

    const mismatches: Array<{ orderId: string; orderNumber: string | null; current: OrderStatus; expected: OrderStatus }> = [];
    for (const order of orders) {
      if (order.purchaseOrders.length === 0) continue;
      const expected = this.states.deriveOrderStatus(order.status, order.purchaseOrders.map((po) => po.status));
      if (expected && expected !== order.status) {
        mismatches.push({ orderId: order.id, orderNumber: order.orderNumber, current: order.status, expected });
      }
    }
    return mismatches;
  }
}


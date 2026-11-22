// SupplyBridge (c) 2026 www.djkz.top | 开发者: 微信 XTZDDJ / QQ 248197309 / admin@djkz.top
import { Injectable } from '@nestjs/common';
import {
  InventoryIssueSeverity,
  Prisma,
  PurchaseOrderStatus,
  ShipmentStatus,
} from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { InventoryAlertService } from './inventory-alert.service';

type TransactionClient = Prisma.TransactionClient;

export type ShipmentProblemCode =
  | 'SHIPMENT_MISSING_FOR_SHIPPED'
  | 'SHIPMENT_MISSING_FOR_RECEIVED'
  | 'SHIPMENT_CARRIER_MISSING'
  | 'SHIPMENT_TRACKING_MISSING';

export interface ShipmentProblem {
  code: ShipmentProblemCode;
  alertType: string;
  severity: InventoryIssueSeverity;
  message: string;
}

export interface ShipmentEvidence {
  purchaseOrderId: string;
  purchaseOrderStatus: PurchaseOrderStatus;
  shipments: Array<{
    id: string;
    carrier: string;
    trackingNumber: string;
    status: ShipmentStatus;
    shippedAt: string | null;
  }>;
  hasShipment: boolean;
  hasValidShipment: boolean;
  problems: ShipmentProblem[];
}

export interface ShipmentEvidenceScanResult {
  scanned: number;
  opened: number;
  resolved: number;
}

const VALID_SHIPMENT_STATUSES: ShipmentStatus[] = [
  ShipmentStatus.SHIPPED,
  ShipmentStatus.IN_TRANSIT,
  ShipmentStatus.DELIVERED,
];

const ALL_ALERT_TYPES = [
  'shipment.missing_for_shipped',
  'shipment.missing_for_received',
  'shipment.carrier_missing',
  'shipment.tracking_missing',
];

@Injectable()
export class ShipmentEvidenceService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly alerts: InventoryAlertService,
  ) {}

  inspectPurchaseOrder(input: {
    id: string;
    status: PurchaseOrderStatus;
    shipments?: Array<{
      id: string;
      carrier: string;
      trackingNumber: string;
      status: ShipmentStatus;
      shippedAt: Date | null;
    }>;
  }): ShipmentEvidence {
    const shipments = (input.shipments ?? []).map((shipment) => ({
      ...shipment,
      shippedAt: shipment.shippedAt ? shipment.shippedAt.toISOString() : null,
    }));
    const problems: ShipmentProblem[] = [];

    if (input.status === PurchaseOrderStatus.SHIPPED && shipments.length === 0) {
      problems.push({
        code: 'SHIPMENT_MISSING_FOR_SHIPPED',
        alertType: 'shipment.missing_for_shipped',
        severity: InventoryIssueSeverity.CRITICAL,
        message: '供应商已发货，但系统尚未取得物流记录。请联系供应商获取真实物流信息。',
      });
    }

    if (input.status === PurchaseOrderStatus.RECEIVED && shipments.length === 0) {
      problems.push({
        code: 'SHIPMENT_MISSING_FOR_RECEIVED',
        alertType: 'shipment.missing_for_received',
        severity: InventoryIssueSeverity.WARNING,
        message: '采购单已登记收货，但缺少供应商物流记录；请补充线下配送或收货证据。',
      });
    }

    for (const shipment of shipments) {
      if (!shipment.carrier?.trim()) {
        problems.push({
          code: 'SHIPMENT_CARRIER_MISSING',
          alertType: 'shipment.carrier_missing',
          severity: InventoryIssueSeverity.WARNING,
          message: `物流记录 ${shipment.id} 缺少物流公司。`,
        });
      }
      if (!shipment.trackingNumber?.trim()) {
        problems.push({
          code: 'SHIPMENT_TRACKING_MISSING',
          alertType: 'shipment.tracking_missing',
          severity: InventoryIssueSeverity.WARNING,
          message: `物流记录 ${shipment.id} 缺少运单号。`,
        });
      }
    }

    const hasValidShipment = shipments.some(
      (shipment) =>
        VALID_SHIPMENT_STATUSES.includes(shipment.status) &&
        shipment.carrier?.trim() &&
        shipment.trackingNumber?.trim(),
    );

    return {
      purchaseOrderId: input.id,
      purchaseOrderStatus: input.status,
      shipments,
      hasShipment: shipments.length > 0,
      hasValidShipment,
      problems,
    };
  }

  async scanTenant(tenantId: string): Promise<ShipmentEvidenceScanResult> {
    const purchaseOrders = await this.prisma.purchaseOrder.findMany({
      where: {
        tenantId,
        status: { in: [PurchaseOrderStatus.SHIPPED, PurchaseOrderStatus.RECEIVED] },
      },
      include: { shipments: true },
    });

    let opened = 0;
    let resolved = 0;
    for (const purchaseOrder of purchaseOrders) {
      const evidence = this.inspectPurchaseOrder(purchaseOrder);
      const result = await this.prisma.$transaction((tx) =>
        this.persistEvidence(tx, tenantId, evidence),
      );
      opened += result.opened;
      resolved += result.resolved;
    }

    return { scanned: purchaseOrders.length, opened, resolved };
  }

  async scanAll(): Promise<ShipmentEvidenceScanResult> {
    const tenants = await this.prisma.tenant.findMany({ select: { id: true } });
    const totals: ShipmentEvidenceScanResult = { scanned: 0, opened: 0, resolved: 0 };
    for (const tenant of tenants) {
      const result = await this.scanTenant(tenant.id);
      totals.scanned += result.scanned;
      totals.opened += result.opened;
      totals.resolved += result.resolved;
    }
    return totals;
  }

  async describeForPurchaseOrder(
    tenantId: string,
    purchaseOrderId: string,
  ): Promise<ShipmentEvidence & { activeAlerts: Array<{ type: string; message: string; lastSeenAt: string }> }> {
    const purchaseOrder = await this.prisma.purchaseOrder.findFirstOrThrow({
      where: { id: purchaseOrderId, tenantId },
      include: { shipments: true },
    });
    const evidence = this.inspectPurchaseOrder(purchaseOrder);
    const alerts = await this.prisma.inventoryAlert.findMany({
      where: {
        tenantId,
        targetType: 'purchase_order',
        targetId: purchaseOrderId,
        type: { in: ALL_ALERT_TYPES },
        status: 'OPEN',
      },
      select: { type: true, message: true, lastSeenAt: true },
      orderBy: { lastSeenAt: 'desc' },
    });
    return {
      ...evidence,
      activeAlerts: alerts.map((alert) => ({
        ...alert,
        lastSeenAt: alert.lastSeenAt.toISOString(),
      })),
    };
  }

  private async persistEvidence(
    tx: TransactionClient,
    tenantId: string,
    evidence: ShipmentEvidence,
  ): Promise<{ opened: number; resolved: number }> {
    const expected = new Map(evidence.problems.map((problem) => [problem.alertType, problem]));
    let opened = 0;

    for (const problem of evidence.problems) {
      const wasRaised = await this.alerts.raise(
        {
          tenantId,
          type: problem.alertType,
          severity: problem.severity,
          targetType: 'purchase_order',
          targetId: evidence.purchaseOrderId,
          title: problem.message,
          message: problem.message,
        },
        tx,
      );
      if (wasRaised) opened += 1;
    }

    const currentAlerts = await tx.inventoryAlert.findMany({
      where: {
        tenantId,
        targetType: 'purchase_order',
        targetId: evidence.purchaseOrderId,
        type: { in: ALL_ALERT_TYPES },
      },
      select: { id: true, type: true, status: true },
    });

    let resolved = 0;
    for (const alert of currentAlerts) {
      if (expected.has(alert.type)) continue;
      if (alert.status !== 'OPEN') continue;
      await tx.inventoryAlert.update({
        where: { id: alert.id },
        data: { status: 'RESOLVED', resolvedAt: new Date() },
      });
      resolved += 1;
    }

    return { opened, resolved };
  }
}

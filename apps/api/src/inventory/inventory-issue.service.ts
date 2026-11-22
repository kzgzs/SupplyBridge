// SupplyBridge (c) 2026 www.djkz.top | 开发者: 微信 XTZDDJ / QQ 248197309 / admin@djkz.top
import { ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import {
  InventoryIssueActionType,
  InventoryIssueSeverity,
  InventoryIssueStatus,
  Prisma,
} from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { IssueActionDto, IssueQueryDto } from './dto/inventory-issue.dto';
import { InventoryAlertService } from './inventory-alert.service';
import { PURCHASE_VERIFICATION_ORDER } from '../procurement/verification-order';
import { ShipmentEvidenceService } from './shipment-evidence.service';

type UserLike = { sub: string; role: string; tenantId: string; supplierId?: string | null };

const NEXT_ACTIONS: Record<InventoryIssueStatus, InventoryIssueActionType | null> = {
  OPEN: InventoryIssueActionType.ACKNOWLEDGE,
  ACKNOWLEDGED: InventoryIssueActionType.RESOLVE,
  RESOLVED: InventoryIssueActionType.REOPEN,
  IGNORED: InventoryIssueActionType.REOPEN,
};

@Injectable()
export class InventoryIssueService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly alerts: InventoryAlertService,
    private readonly shipmentEvidenceService: ShipmentEvidenceService,
  ) {}

  private static isStaff(role: string): boolean {
    return role === 'PLATFORM_ADMIN' || role === 'MERCHANT_ADMIN';
  }


  private async supplierScope(user: UserLike): Promise<Prisma.InventoryReconciliationIssueWhereInput> {
    if (user.role !== 'SUPPLIER_USER') return {};
    const [purchaseOrders, products] = await Promise.all([
      this.prisma.purchaseOrder.findMany({
        where: { tenantId: user.tenantId, supplierId: user.supplierId ?? '__none__' },
        select: { id: true },
      }),
      this.prisma.supplierProduct.findMany({
        where: { tenantId: user.tenantId, supplierId: user.supplierId ?? '__none__' },
        select: { id: true },
      }),
    ]);
    return {
      OR: [
        { purchaseOrderId: { in: purchaseOrders.map((row) => row.id) } },
        { supplierProductId: { in: products.map((row) => row.id) } },
      ],
    };
  }

  async list(user: UserLike, query: IssueQueryDto) {
    return this.prisma.inventoryReconciliationIssue.findMany({
      where: {
        tenantId: user.tenantId,
        ...(await this.supplierScope(user)),
        ...(query.status ? { status: query.status as InventoryIssueStatus } : {}),
        ...(query.type ? { type: query.type as never } : {}),
        ...(query.severity ? { severity: query.severity as InventoryIssueSeverity } : {}),
      },
      include: { actions: { orderBy: { createdAt: 'desc' }, take: 10 } },
      orderBy: [{ status: 'asc' }, { lastSeenAt: 'desc' }],
      take: 100,
    });
  }

  async get(user: UserLike, id: string) {
    const issue = await this.prisma.inventoryReconciliationIssue.findFirst({
      where: { id, tenantId: user.tenantId },
      include: { actions: { orderBy: { createdAt: 'desc' } } },
    });
    if (!issue) throw new NotFoundException('异常不存在或无权访问');

    const purchaseOrder = issue.purchaseOrderId
      ? await this.prisma.purchaseOrder.findFirst({
          where: {
            id: issue.purchaseOrderId,
            tenantId: user.tenantId,
            ...(user.role === 'SUPPLIER_USER' ? { supplierId: user.supplierId ?? '__none__' } : {}),
          },
          select: {
            id: true,
            status: true,
            statusReason: true,
            supplierOrderNumber: true,
            totalCost: true,
            currency: true,
            acceptedAt: true,
            shippedAt: true,
            supplier: { select: { id: true, name: true, code: true } },
            shipments: { select: { id: true, carrier: true, trackingNumber: true, status: true, shippedAt: true } },
            verifications: {
              orderBy: PURCHASE_VERIFICATION_ORDER,
              take: 5,
              select: { id: true, method: true, result: true, summary: true, checkedAt: true, supplierOrderNumber: true, details: true },
            },
          },
        })
      : null;

    const order = issue.orderId
      ? await this.prisma.order.findFirst({
          where: {
            id: issue.orderId,
            tenantId: user.tenantId,
            ...(user.role === 'SUPPLIER_USER' && purchaseOrder
              ? { purchaseOrders: { some: { id: purchaseOrder.id } } }
              : {}),
          },
          select: {
            id: true,
            orderNumber: true,
            externalOrderId: true,
            status: true,
            currency: true,
            totalSaleAmount: true,
            placedAt: true,
          },
        })
      : null;

    const supplierProduct = issue.supplierProductId
      ? await this.prisma.supplierProduct.findFirst({
          where: {
            id: issue.supplierProductId,
            tenantId: user.tenantId,
            ...(user.role === 'SUPPLIER_USER' ? { supplierId: user.supplierId ?? '__none__' } : {}),
          },
          select: {
            id: true,
            title: true,
            externalProductId: true,
            costPrice: true,
            currency: true,
            isActive: true,
            supplier: { select: { id: true, name: true, code: true } },
          },
        })
      : null;

    const auditLogs = await this.prisma.auditLog.findMany({
      where: { tenantId: user.tenantId, targetId: id },
      orderBy: { createdAt: 'desc' },
      take: 20,
      select: { id: true, actorId: true, action: true, metadata: true, createdAt: true },
    });

    if (user.role === 'SUPPLIER_USER' && !purchaseOrder && !supplierProduct) {
      throw new NotFoundException('异常不存在或无权访问');
    }

    return {
      ...issue,
      order,
      purchaseOrder,
      supplierProduct,
      auditLogs,
      latestVerification: purchaseOrder?.verifications?.[0] ?? null,
      shipmentEvidence: purchaseOrder
        ? await this.shipmentEvidenceService.describeForPurchaseOrder(user.tenantId, purchaseOrder.id)
        : null,
    };
  }

  async act(user: UserLike, id: string, requested: InventoryIssueActionType, dto: IssueActionDto) {
    if (!InventoryIssueService.isStaff(user.role)) {
      throw new ForbiddenException('仅管理员可处理库存异常');
    }
    if (requested === InventoryIssueActionType.IGNORE && !dto.note?.trim()) {
      throw new ForbiddenException('忽略异常必须填写原因');
    }

    return this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM inventory_reconciliation_issues WHERE id=${id}::uuid FOR UPDATE`;
      const issue = await tx.inventoryReconciliationIssue.findFirst({
        where: { id, tenantId: user.tenantId },
      });
      if (!issue) throw new NotFoundException('异常不存在或无权访问');

      const to = this.targetStatus(issue.status, requested);
      if (to === issue.status && requested !== InventoryIssueActionType.REOPEN) return issue;

      const now = new Date();
      const actorData = {
        [InventoryIssueActionType.ACKNOWLEDGE]: { acknowledgedById: user.sub, acknowledgedAt: now },
        [InventoryIssueActionType.RESOLVE]: { resolvedById: user.sub, resolvedAt: now },
        [InventoryIssueActionType.IGNORE]: { ignoredById: user.sub, ignoredAt: now },
        [InventoryIssueActionType.REOPEN]: {},
      }[requested] as Prisma.InventoryReconciliationIssueUpdateInput;

      const updated = await tx.inventoryReconciliationIssue.update({
        where: { id },
        data: {
          ...actorData,
          status: to,
          lastNote: dto.note?.trim() || issue.lastNote,
          ...(requested === InventoryIssueActionType.RESOLVE ? { resolvedAt: now } : {}),
        },
      });
      await tx.inventoryIssueAction.create({
        data: {
          tenantId: user.tenantId,
          issueId: id,
          actorId: user.sub,
          action: requested,
          fromStatus: issue.status,
          toStatus: to,
          note: dto.note?.trim() || this.defaultNote(requested),
        },
      });
      await tx.auditLog.create({
        data: {
          tenantId: user.tenantId,
          actorId: user.sub,
          action: `inventory_issue.${requested.toLowerCase()}`,
          resourceType: 'inventory_issue',
          targetId: id,
          metadata: { from: issue.status, to, note: dto.note ?? null },
        },
      });
      if (requested === InventoryIssueActionType.RESOLVE || requested === InventoryIssueActionType.IGNORE) {
        await this.alerts.resolve(
          { tenantId: user.tenantId, type: issue.type, targetType: 'inventory_issue', targetId: id },
          tx,
        );
      }
      if (requested === InventoryIssueActionType.REOPEN) {
        await this.alerts.raise(
          { tenantId: user.tenantId, type: issue.type, severity: issue.severity, targetType: 'inventory_issue', targetId: id, title: issue.summary, message: issue.summary },
          tx,
        );
      }
      return updated;
    });
  }

  private targetStatus(current: InventoryIssueStatus, action: InventoryIssueActionType): InventoryIssueStatus {
    switch (action) {
      case InventoryIssueActionType.ACKNOWLEDGE:
        if (current !== InventoryIssueStatus.OPEN) throw new ForbiddenException('仅 OPEN 异常可确认');
        return InventoryIssueStatus.ACKNOWLEDGED;
      case InventoryIssueActionType.RESOLVE:
        if (current === InventoryIssueStatus.RESOLVED) return current;
        if (current === InventoryIssueStatus.IGNORED) throw new ForbiddenException('已忽略异常需先重新打开');
        return InventoryIssueStatus.RESOLVED;
      case InventoryIssueActionType.IGNORE:
        if (current === InventoryIssueStatus.IGNORED) return current;
        if (current === InventoryIssueStatus.RESOLVED) throw new ForbiddenException('已解决异常不能忽略');
        return InventoryIssueStatus.IGNORED;
      case InventoryIssueActionType.REOPEN:
        if (current === InventoryIssueStatus.OPEN) return current;
        return InventoryIssueStatus.OPEN;
    }
  }

  private defaultNote(action: InventoryIssueActionType): string {
    const notes: Record<InventoryIssueActionType, string> = {
      ACKNOWLEDGE: '人工确认异常',
      RESOLVE: '人工确认异常已解决',
      IGNORE: '人工忽略异常',
      REOPEN: '重新打开异常',
    };
    return notes[action];
  }
}

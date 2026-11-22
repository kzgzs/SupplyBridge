// SupplyBridge (c) 2026 www.djkz.top | 开发者: 微信 XTZDDJ / QQ 248197309 / admin@djkz.top
import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  AfterSalesShipmentDirection,
  AfterSalesStatus,
  AfterSalesType,
  Prisma,
  ShipmentStatus,
} from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import type { AccessTokenPayload } from '../auth/auth.types';
import {
  AfterSalesShipmentDto,
  CreateAfterSalesDto,
  ReviewAfterSalesDto,
  SupplierAfterSalesResultDto,
} from './dto';

@Injectable()
export class AfterSalesService {
  constructor(private readonly prisma: PrismaService) {}

  async list(user: AccessTokenPayload) {
    return this.prisma.afterSalesCase.findMany({
      where: { tenantId: user.tenantId },
      include: { items: true, shipments: true },
      orderBy: { createdAt: 'desc' },
    });
  }

  async get(user: AccessTokenPayload, id: string) {
    const record = await this.prisma.afterSalesCase.findFirst({
      where: { id, tenantId: user.tenantId },
      include: {
        items: true,
        shipments: true,
        order: { select: { id: true, orderNumber: true, status: true } },
      },
    });
    if (!record) throw new NotFoundException('售后单不存在或无权访问');
    return record;
  }

  async create(user: AccessTokenPayload, dto: CreateAfterSalesDto) {
    const order = await this.prisma.order.findFirst({
      where: { id: dto.orderId, tenantId: user.tenantId },
      include: { items: true },
    });
    if (!order) throw new NotFoundException('销售订单不存在或无权访问');
    if (dto.items.length === 0) throw new BadRequestException('售后明细不能为空');
    if (['PENDING', 'CANCELLED', 'REFUNDED'].includes(order.status)) {
      throw new BadRequestException('当前订单状态为 ' + order.status + '，不能申请售后');
    }
    if (!dto.reason.trim()) throw new BadRequestException('售后原因不能为空');

    const itemMap = new Map(order.items.map((item) => [item.id, item]));
    let refundTotal = new Prisma.Decimal(0);
    for (const item of dto.items) {
      const orderItem = itemMap.get(item.orderItemId);
      if (!orderItem) throw new BadRequestException('售后明细不属于指定订单');

      const existingItems = await this.prisma.afterSalesItem.findMany({
        where: {
          orderItemId: orderItem.id,
          case: { status: { notIn: [AfterSalesStatus.REJECTED, AfterSalesStatus.CANCELLED] } },
        },
        select: { quantity: true, refundAmount: true },
      });
      const usedQuantity = existingItems.reduce((sum, existing) => sum + existing.quantity, 0);
      const usedAmount = existingItems.reduce(
        (sum, existing) => sum.plus(existing.refundAmount),
        new Prisma.Decimal(0),
      );
      if (item.quantity + usedQuantity > orderItem.quantity) {
        throw new BadRequestException('售后数量累计不能超过订单商品数量');
      }

      const requested = item.refundAmount ?? Number(
        orderItem.lineTotal.div(orderItem.quantity).mul(item.quantity).toFixed(4),
      );
      if (new Prisma.Decimal(requested).greaterThan(orderItem.lineTotal.minus(usedAmount))) {
        throw new BadRequestException('退款金额累计不能超过该行剩余可退款金额');
      }
      refundTotal = refundTotal.plus(requested);
    }

    const record = await this.prisma.$transaction(async (tx) => {
      const afterSalesCase = await tx.afterSalesCase.create({
        data: {
          tenantId: user.tenantId,
          orderId: order.id,
          type: dto.type,
          status: AfterSalesStatus.REQUESTED,
          reason: dto.reason,
          currency: order.currency,
          refundAmount: refundTotal,
          requestedById: user.sub,
        },
      });

      for (const item of dto.items) {
        const orderItem = itemMap.get(item.orderItemId)!;
        const poItem = await tx.purchaseOrderItem.findFirst({
          where: { orderItemId: orderItem.id },
          select: { purchaseOrderId: true },
        });
        const amount = new Prisma.Decimal(
          item.refundAmount ?? Number(
            orderItem.lineTotal.div(orderItem.quantity).mul(item.quantity).toFixed(4),
          ),
        );
        await tx.afterSalesItem.create({
          data: {
            tenantId: user.tenantId,
            caseId: afterSalesCase.id,
            orderItemId: orderItem.id,
            purchaseOrderId: poItem?.purchaseOrderId ?? null,
            quantity: item.quantity,
            refundAmount: amount,
            responsibility: item.responsibility ?? 'MERCHANT',
            note: item.note,
          },
        });
      }

      await tx.auditLog.create({
        data: {
          tenantId: user.tenantId,
          actorId: user.sub,
          action: 'after_sales.created',
          resourceType: 'after_sales_case',
          targetId: afterSalesCase.id,
        },
      });
      return afterSalesCase;
    });
    return this.get(user, record.id);
  }

  private async enqueueWooCommerceSync(
    tx: Prisma.TransactionClient,
    tenantId: string,
    caseId: string,
    event: string,
  ): Promise<void> {
    const idempotencyKey = `${caseId}:${event}`;
    const existing = await tx.outboxTask.findFirst({
      where: { tenantId, topic: 'woocommerce.after_sales.updated', idempotencyKey },
      select: { id: true },
    });
    if (existing) return;
    await tx.outboxTask.create({
      data: {
        tenantId,
        topic: 'woocommerce.after_sales.updated',
        idempotencyKey,
        payload: { afterSalesCaseId: caseId, event },
      },
    });
  }

  private async enqueueReplacementRequired(
    tx: Prisma.TransactionClient,
    tenantId: string,
    caseId: string,
  ): Promise<void> {
    const idempotencyKey = `${caseId}:replacement-required`;
    const existing = await tx.outboxTask.findFirst({
      where: { tenantId, topic: 'after_sales.replacement_required', idempotencyKey },
      select: { id: true },
    });
    if (existing) return;
    await tx.outboxTask.create({
      data: {
        tenantId,
        topic: 'after_sales.replacement_required',
        idempotencyKey,
        payload: { afterSalesCaseId: caseId },
      },
    });
  }

  async review(user: AccessTokenPayload, id: string, dto: ReviewAfterSalesDto) {
    const current = await this.get(user, id);
    if (current.status !== AfterSalesStatus.REQUESTED) {
      throw new BadRequestException('只有待审核售后单可以审核');
    }

    const status = dto.decision === 'REJECT'
      ? AfterSalesStatus.REJECTED
      : current.type === AfterSalesType.REFUND
        ? AfterSalesStatus.APPROVED
        : AfterSalesStatus.AWAITING_RETURN;
    const hasSupplierLiability = current.items.some(
      (item) => item.purchaseOrderId && item.responsibility === 'SUPPLIER',
    );
    const finalStatus = dto.decision === 'APPROVE' && hasSupplierLiability
      ? AfterSalesStatus.AWAITING_SUPPLIER
      : status;

    await this.prisma.$transaction(async (tx) => {
      await tx.afterSalesCase.update({
        where: { id: current.id },
        data: {
          status: finalStatus,
          reviewedById: user.sub,
          reviewedAt: new Date(),
        },
      });
      await tx.auditLog.create({
        data: {
          tenantId: user.tenantId,
          actorId: user.sub,
          action: dto.decision === 'REJECT' ? 'after_sales.rejected' : 'after_sales.approved',
          resourceType: 'after_sales_case',
          targetId: current.id,
          metadata: { note: dto.note ?? null, supplierLiability: hasSupplierLiability },
        },
      });
      if (dto.decision === 'APPROVE') {
        await this.enqueueWooCommerceSync(tx, user.tenantId, current.id, 'reviewed');
      }
    });
    return this.get(user, id);
  }

  async addShipment(user: AccessTokenPayload, id: string, dto: AfterSalesShipmentDto) {
    const current = await this.get(user, id);
    if (!([
      AfterSalesStatus.AWAITING_RETURN,
      AfterSalesStatus.APPROVED,
      AfterSalesStatus.AWAITING_REPLACEMENT,
    ] as AfterSalesStatus[]).includes(current.status)) {
      throw new BadRequestException('当前售后状态不允许登记物流');
    }
    if (dto.afterSalesItemId && !current.items.some((item) => item.id === dto.afterSalesItemId)) {
      throw new BadRequestException('物流明细不属于该售后单');
    }
    const direction = current.type === AfterSalesType.EXCHANGE &&
      current.status === AfterSalesStatus.AWAITING_REPLACEMENT
      ? AfterSalesShipmentDirection.REPLACEMENT
      : AfterSalesShipmentDirection.RETURN;

    await this.prisma.$transaction(async (tx) => {
      await tx.afterSalesShipment.create({
        data: {
          tenantId: user.tenantId,
          caseId: id,
          afterSalesItemId: dto.afterSalesItemId ?? null,
          direction,
          carrier: dto.carrier,
          trackingNumber: dto.trackingNumber,
          status: ShipmentStatus.SHIPPED,
          shippedAt: new Date(),
        },
      });
      await this.enqueueWooCommerceSync(tx, user.tenantId, id, 'shipment');
    });
    return this.get(user, id);
  }

  async receiveReturn(user: AccessTokenPayload, id: string) {
    const current = await this.get(user, id);
    if (current.status !== AfterSalesStatus.AWAITING_RETURN) {
      throw new BadRequestException('当前售后单未等待退货');
    }
    const next = current.type === AfterSalesType.EXCHANGE
      ? AfterSalesStatus.AWAITING_REPLACEMENT
      : AfterSalesStatus.COMPLETED;

    await this.prisma.$transaction(async (tx) => {
      await tx.afterSalesCase.update({
        where: { id },
        data: {
          status: next,
          resolvedAt: next === AfterSalesStatus.COMPLETED ? new Date() : null,
        },
      });
      await tx.afterSalesShipment.updateMany({
        where: { caseId: id, direction: AfterSalesShipmentDirection.RETURN },
        data: { status: ShipmentStatus.DELIVERED, deliveredAt: new Date() },
      });
      await tx.auditLog.create({
        data: {
          tenantId: user.tenantId,
          actorId: user.sub,
          action: 'after_sales.return_received',
          resourceType: 'after_sales_case',
          targetId: id,
        },
      });
      await this.enqueueWooCommerceSync(tx, user.tenantId, id, 'return_received');
      if (current.type === AfterSalesType.EXCHANGE) {
        await this.enqueueReplacementRequired(tx, user.tenantId, id);
      }
    });
    return this.get(user, id);
  }


  private supplierCaseInclude() {
    return {
      items: {
        include: {
          purchaseOrder: { select: { id: true, supplierId: true, status: true } },
          orderItem: { select: { id: true, titleSnapshot: true, quantity: true } },
        },
      },
      shipments: true,
      order: { select: { id: true, orderNumber: true, status: true } },
    } satisfies Prisma.AfterSalesCaseInclude;
  }

  async supplierList(user: AccessTokenPayload) {
    if (user.role !== 'SUPPLIER_USER') throw new ForbiddenException('仅供应商用户可执行该操作');
    return this.prisma.afterSalesCase.findMany({
      where: {
        tenantId: user.tenantId,
        items: {
          some: {
            responsibility: 'SUPPLIER',
            purchaseOrder: { supplierId: user.supplierId ?? '__none__' },
          },
        },
      },
      include: this.supplierCaseInclude(),
      orderBy: { createdAt: 'desc' },
    });
  }

  async supplierGet(user: AccessTokenPayload, id: string) {
    if (user.role !== 'SUPPLIER_USER') throw new ForbiddenException('仅供应商用户可执行该操作');
    const record = await this.prisma.afterSalesCase.findFirst({
      where: {
        id,
        tenantId: user.tenantId,
        items: {
          some: {
            responsibility: 'SUPPLIER',
            purchaseOrder: { supplierId: user.supplierId ?? '__none__' },
          },
        },
      },
      include: this.supplierCaseInclude(),
    });
    if (!record) throw new NotFoundException('售后单不存在或未分配给该供应商');
    return record;
  }

  async submitSupplierResult(
    user: AccessTokenPayload,
    id: string,
    dto: SupplierAfterSalesResultDto,
  ) {
    const current = await this.supplierGet(user, id);
    const assignedItems = current.items.filter(
      (item) => item.responsibility === 'SUPPLIER' &&
        item.purchaseOrder?.supplierId === user.supplierId,
    );
    if (assignedItems.length === 0) throw new ForbiddenException('该售后单没有分配给当前供应商的责任事项');

    const sameResult = assignedItems.every((item) => {
      const result = item.supplierResult as Prisma.JsonObject | null;
      return result?.outcome === dto.outcome;
    });
    if (sameResult) {
      if ((dto.outcome === 'PROCESSED' && current.status === AfterSalesStatus.COMPLETED) ||
        ((dto.outcome === 'REJECT_RESPONSIBILITY' || dto.outcome === 'REQUIRES_MERCHANT') &&
          current.status === AfterSalesStatus.MANUAL_REVIEW) ||
        (dto.outcome === 'ACCEPT_RESPONSIBILITY' &&
          current.status === AfterSalesStatus.AWAITING_SUPPLIER)) {
        return current;
      }
    }
    if (current.status !== AfterSalesStatus.AWAITING_SUPPLIER) {
      throw new BadRequestException('当前售后状态不允许供应商提交处理结果');
    }

    const submittedAt = new Date();
    const supplierResult: Prisma.InputJsonValue = {
      outcome: dto.outcome,
      note: dto.note ?? null,
      submittedById: user.sub,
      submittedAt: submittedAt.toISOString(),
      paymentRefundProof: false,
    };

    let nextStatus: AfterSalesStatus = AfterSalesStatus.AWAITING_SUPPLIER;
    if (dto.outcome === 'REJECT_RESPONSIBILITY' || dto.outcome === 'REQUIRES_MERCHANT') {
      nextStatus = AfterSalesStatus.MANUAL_REVIEW;
    } else if (dto.outcome === 'PROCESSED') {
      const allSupplierItemsHandled = current.items
        .filter((item) => item.responsibility === 'SUPPLIER')
        .every((item) => item.purchaseOrder?.supplierId === user.supplierId);
      nextStatus = allSupplierItemsHandled && current.items.every((item) => item.responsibility === 'SUPPLIER')
        ? AfterSalesStatus.COMPLETED
        : AfterSalesStatus.MANUAL_REVIEW;
    }

    const actionByOutcome = {
      ACCEPT_RESPONSIBILITY: 'after_sales.supplier_responsibility_accepted',
      REJECT_RESPONSIBILITY: 'after_sales.supplier_responsibility_rejected',
      PROCESSED: 'after_sales.supplier_processed',
      REQUIRES_MERCHANT: 'after_sales.supplier_requires_merchant',
    } as const;

    await this.prisma.$transaction(async (tx) => {
      await tx.afterSalesItem.updateMany({
        where: { id: { in: assignedItems.map((item) => item.id) } },
        data: { supplierResult },
      });
      await tx.afterSalesCase.update({
        where: { id: current.id },
        data: {
          status: nextStatus,
          resolvedAt: nextStatus === AfterSalesStatus.COMPLETED ? submittedAt : null,
        },
      });
      await tx.auditLog.create({
        data: {
          tenantId: user.tenantId,
          actorId: user.sub,
          action: actionByOutcome[dto.outcome],
          resourceType: 'after_sales_case',
          targetId: current.id,
          metadata: {
            outcome: dto.outcome,
            note: dto.note ?? null,
            paymentRefundProof: false,
            itemIds: assignedItems.map((item) => item.id),
          },
        },
      });
      if (nextStatus === AfterSalesStatus.COMPLETED) {
        await this.enqueueWooCommerceSync(tx, user.tenantId, current.id, 'completed');
      } else {
        await this.enqueueWooCommerceSync(tx, user.tenantId, current.id, 'supplier_result');
      }
    });
    return this.supplierGet(user, id);
  }

  async completeReplacementReceived(
    tx: Prisma.TransactionClient,
    actorId: string,
    purchaseOrderId: string,
  ): Promise<void> {
    const purchaseOrder = await tx.purchaseOrder.findUniqueOrThrow({
      where: { id: purchaseOrderId },
      select: { id: true, tenantId: true, afterSalesCaseId: true },
    });
    if (!purchaseOrder.afterSalesCaseId) return;

    const caseRecord = await tx.afterSalesCase.findUnique({
      where: { id: purchaseOrder.afterSalesCaseId },
      include: { replacementPurchaseOrders: { select: { id: true, status: true } } },
    });
    if (!caseRecord || caseRecord.tenantId !== purchaseOrder.tenantId) {
      throw new BadRequestException('补发采购单关联售后单无效');
    }
    if (caseRecord.status === AfterSalesStatus.COMPLETED) return;
    if (caseRecord.status !== AfterSalesStatus.AWAITING_REPLACEMENT) {
      throw new BadRequestException('当前售后状态不允许按补发收货推进');
    }

    await tx.auditLog.create({
      data: {
        tenantId: purchaseOrder.tenantId,
        actorId,
        action: 'after_sales.replacement_received',
        resourceType: 'after_sales_case',
        targetId: caseRecord.id,
        metadata: { purchaseOrderId },
      },
    });

    const allReceived = caseRecord.replacementPurchaseOrders.length > 0 &&
      caseRecord.replacementPurchaseOrders.every((po) => po.status === 'RECEIVED');
    if (!allReceived) return;

    await tx.afterSalesCase.update({
      where: { id: caseRecord.id },
      data: { status: AfterSalesStatus.COMPLETED, resolvedAt: new Date() },
    });
    await tx.auditLog.create({
      data: {
        tenantId: purchaseOrder.tenantId,
        actorId,
        action: 'after_sales.completed',
        resourceType: 'after_sales_case',
        targetId: caseRecord.id,
        metadata: { triggeredBy: 'replacement_received', purchaseOrderId },
      },
    });
    await this.enqueueWooCommerceSync(tx, purchaseOrder.tenantId, caseRecord.id, 'completed');
 }


  async complete(user: AccessTokenPayload, id: string) {
    const current = await this.get(user, id);
    if (([
      AfterSalesStatus.REJECTED,
      AfterSalesStatus.CANCELLED,
      AfterSalesStatus.COMPLETED,
      AfterSalesStatus.AWAITING_SUPPLIER,
    ] as AfterSalesStatus[]).includes(current.status)) {
      throw new BadRequestException('当前售后状态不能完成');
    }

    await this.prisma.$transaction(async (tx) => {
      await tx.afterSalesCase.update({
        where: { id },
        data: { status: AfterSalesStatus.COMPLETED, resolvedAt: new Date() },
      });
      await tx.auditLog.create({
        data: {
          tenantId: user.tenantId,
          actorId: user.sub,
          action: 'after_sales.completed',
          resourceType: 'after_sales_case',
          targetId: id,
        },
      });
      await this.enqueueWooCommerceSync(tx, user.tenantId, id, 'completed');
    });
    return this.get(user, id);
  }
}

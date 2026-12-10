// SupplyBridge (c) 2026 www.djkz.top | 开发者: 微信 XTZDDJ / QQ 248197309 / admin@djkz.top
import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  PurchaseOrderStatus,
  type Prisma,
} from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { SupplierConnectorRouter } from '../connectors/supplier-connector.router';
import { FulfillmentStateService } from '../fulfillment/state-machine';
import { InventoryReservationService } from '../inventory/inventory-reservation.service';
import type { AccessTokenPayload } from '../auth/auth.types';
import { CancelOrderDto } from './dto/cancel-order.dto';

type TransactionClient = Prisma.TransactionClient;

export const MANUAL_EXCEPTION_ACTIONS = new Set([
  'order.cancel.manual',
  'purchase_order.cancel.manual',
  'purchase_order.cancel_dead',
  'purchase_order.external_created_after_cancel',
  'purchase_order.creation_dead',
  'purchase_order.creation_in_flight',
]);

interface PurchaseCancellationResult {
  purchaseOrderId: string;
  status: PurchaseOrderStatus;
  action:
    | 'CANCELLED'
    | 'CANCELLATION_PENDING'
    | 'REQUIRES_MANUAL'
    | 'IN_FLIGHT'
    | 'BLOCKED_SHIPPED'
    | 'REJECTED';
  reason?: string;
}

@Injectable()
export class OrdersService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly supplierConnector: SupplierConnectorRouter,
    private readonly states: FulfillmentStateService,
    private readonly inventoryReservations: InventoryReservationService,
  ) {}

  private filterByUser(user: AccessTokenPayload) {
    if (user.role === 'SUPPLIER_USER') {
      return {
        tenantId: user.tenantId,
        purchaseOrders: { some: { supplierId: user.supplierId ?? '__none__' } },
      };
    }
    return { tenantId: user.tenantId };
  }

  private assertMerchant(user: AccessTokenPayload): void {
    if (user.role !== 'MERCHANT_ADMIN' && user.role !== 'MERCHANT_STAFF') {
      throw new ForbiddenException('仅商家用户可执行该操作');
    }
  }

  list(user: AccessTokenPayload) {
    return this.prisma.order.findMany({
      where: this.filterByUser(user),
      include: {
        items: true,
        purchaseOrders: {
          include: { supplier: { select: { id: true, name: true } }, shipments: true },
        },
      },
      orderBy: { createdAt: 'desc' },
    });
  }

  async get(user: AccessTokenPayload, id: string) {
    const order = await this.prisma.order.findFirst({
      where: { id, ...this.filterByUser(user) },
      include: {
        items: true,
        purchaseOrders: {
          include: {
            supplier: { select: { id: true, name: true } },
            items: true,
            shipments: true,
          },
        },
      },
    });
    if (!order) throw new NotFoundException('订单不存在或无权访问');
    if (user.role === 'SUPPLIER_USER') {
      const { shippingAddress, customerRef, rawPayload, ...safe } = order;
      return safe;
    }
    return order;
  }

  private async createManualAudit(
    tx: TransactionClient,
    user: AccessTokenPayload,
    action: string,
    targetId: string,
    message: string,
  ): Promise<void> {
    const existing = await tx.auditLog.findFirst({
      where: {
        tenantId: user.tenantId,
        action,
        targetId,
        createdAt: { gt: new Date(Date.now() - 5 * 60 * 1000) },
      },
      select: { id: true },
    });
    if (existing) return;
    await tx.auditLog.create({
      data: {
        tenantId: user.tenantId,
        actorId: user.sub,
        action,
        resourceType: 'purchase_order',
        targetId,
        metadata: { message },
      },
    });
  }

  private async recalculateOrder(
    tx: TransactionClient,
    orderId: string,
  ): Promise<void> {
    const order = await tx.order.findUniqueOrThrow({
      where: { id: orderId },
      include: { purchaseOrders: { select: { status: true } } },
    });
    const statuses = order.purchaseOrders.map((po) => po.status);
    const active = statuses.filter(
      (status) => status !== 'CANCELLED' && status !== 'REJECTED',
    );
    if (
      active.length > 0 &&
      active.every((status) => status === 'RECEIVED') &&
      active.length === statuses.length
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

  async cancel(user: AccessTokenPayload, id: string, dto: CancelOrderDto) {
    this.assertMerchant(user);
    const order = await this.prisma.order.findFirst({
      where: { id, tenantId: user.tenantId },
      include: { purchaseOrders: true },
    });
    if (!order) throw new NotFoundException('订单不存在或无权取消');
    if (order.status === 'REFUNDED') {
      throw new BadRequestException('订单已退款，不能通过普通取消流程处理');
    }
    if (order.status === 'CANCELLED') {
      return {
        orderId: order.id,
        status: 'CANCELLED',
        idempotent: true,
        purchaseOrders: order.purchaseOrders.map((po) => ({
          purchaseOrderId: po.id,
          status: po.status,
          action: po.status === 'CANCELLED' ? 'CANCELLED' : 'REJECTED',
        })),
      };
    }

    const reason = dto.reason ?? '商家取消订单';
    const results: PurchaseCancellationResult[] = [];
    const cancelSupportedByPurchase = new Map<string, boolean>();
    for (const po of order.purchaseOrders) {
      if (!po.supplierOrderNumber) continue;
      const capability = this.supplierConnector.describeCapabilities().cancelPurchaseOrder;
      const supported = capability.status === 'supported'
        || ((await this.supplierConnector.supportsCancel?.(po.id)) ?? false);
      cancelSupportedByPurchase.set(po.id, supported);
    }

    await this.prisma.$transaction(async (tx) => {
      for (const po of order.purchaseOrders) {
        if (po.status === 'SHIPPED' || po.status === 'RECEIVED') {
          results.push({
            purchaseOrderId: po.id,
            status: po.status,
            action: 'BLOCKED_SHIPPED',
            reason: '采购单已发货或已收货，不能自动取消',
          });
          continue;
        }

        if (po.status === 'REJECTED') {
          results.push({
            purchaseOrderId: po.id,
            status: po.status,
            action: 'REJECTED',
            reason: po.statusReason ?? '供应商已拒绝接单',
          });
          continue;
        }

        if (po.status === 'CANCELLED') {
          results.push({
            purchaseOrderId: po.id,
            status: po.status,
            action: 'CANCELLED',
            reason: po.statusReason ?? '采购单已取消',
          });
          continue;
        }

        if (!po.supplierOrderNumber) {
        const creationTasks = await tx.outboxTask.findMany({
          where: {
            tenantId: user.tenantId,
            topic: 'supplier.purchase_order.created',
            idempotencyKey: po.id,
          },
        });
        const creationIds = creationTasks.map((task) => task.id);
        const now = new Date();
        const stopped = await tx.outboxTask.updateMany({
          where: {
            id: { in: creationIds },
            externalCallStartedAt: null,
            OR: [
              { status: 'PENDING' },
              {
                status: 'ENQUEUED',
                OR: [
                  { leaseExpiresAt: null },
                  { leaseExpiresAt: { lte: now } },
                ],
              },
            ],
          },
          data: {
            status: 'DEAD',
            lastError: `销售订单取消，采购任务终止：${reason}`,
            processedAt: new Date(),
          },
        });
        const startedTasks = await tx.outboxTask.findMany({
          where: { id: { in: creationIds }, externalCallStartedAt: { not: null } },
        });
        const createCallInFlight = startedTasks.some(
          (task) => !task.externalCallCompletedAt,
        ) || creationTasks.some((task) =>
          task.status === 'ENQUEUED' &&
          Boolean(task.leaseExpiresAt) &&
          (task.leaseExpiresAt?.getTime() ?? 0) > now.getTime()
        );

        if (createCallInFlight) {
          await this.createManualAudit(
            tx,
            user,
            'purchase_order.creation_in_flight',
            po.id,
            '供应商采购创建请求已发出或结果不明确，取消请求等待外部核实，库存预留继续保留',
          );
          results.push({
            purchaseOrderId: po.id,
            status: po.status,
            action: 'IN_FLIGHT',
            reason: '供应商采购创建请求结果不明确，已进入核实流程，未释放库存预留',
          });
          continue;
        }

        if (startedTasks.length > 0) {
          const message = '供应商采购创建请求已返回但未取得采购单号，需人工核实后才能取消';
          await this.createManualAudit(
            tx,
            user,
            'purchase_order.cancel.manual',
            po.id,
            message,
          );
          results.push({
            purchaseOrderId: po.id,
            status: po.status,
            action: 'REQUIRES_MANUAL',
            reason: message,
          });
          continue;
        }

        if (stopped.count === 0 && creationIds.length === 0) {
          // 本地没有任何采购创建任务，也没有供应商采购单号；不存在外部副作用。
        } else if (stopped.count === 0) {
          const message = '采购创建任务状态已变化且不能确认未发出请求，需人工核实';
          await this.createManualAudit(
            tx,
            user,
            'purchase_order.cancel.manual',
            po.id,
            message,
          );
          results.push({
            purchaseOrderId: po.id,
            status: po.status,
            action: 'REQUIRES_MANUAL',
            reason: message,
          });
          continue;
        }

        this.states.assertPurchaseOrderTransition(po.status, 'CANCELLED');
        await tx.purchaseOrder.update({
          where: { id: po.id },
          data: { status: 'CANCELLED', statusReason: reason },
        });
        await this.inventoryReservations.releaseForPurchaseOrder(tx, {
          tenantId: user.tenantId,
          purchaseOrderId: po.id,
          reason,
          idempotencyKey: `${po.id}:merchant-cancel`,
        });
        results.push({
          purchaseOrderId: po.id,
          status: 'CANCELLED',
          action: 'CANCELLED',
          reason,
        });
          continue;

        }
        const capability =
          this.supplierConnector.describeCapabilities().cancelPurchaseOrder;
        const dynamicallySupported = cancelSupportedByPurchase.get(po.id) ?? false;
        if (capability.status !== 'supported' && !dynamicallySupported) {
          const message = `供应商取消能力为 ${capability.status}，需人工联系供应商取消外部采购单${
            capability.reason ? `：${capability.reason}` : ''
          }`;
          await tx.purchaseOrder.update({
            where: { id: po.id },
            data: { statusReason: message },
          });
          await this.createManualAudit(
            tx,
            user,
            'purchase_order.cancel.manual',
            po.id,
            message,
          );
          results.push({
            purchaseOrderId: po.id,
            status: po.status,
            action: 'REQUIRES_MANUAL',
            reason: message,
          });
          continue;
        }

        const existingCancelTask = await tx.outboxTask.findFirst({
          where: {
            tenantId: user.tenantId,
            topic: 'supplier.purchase_order.cancel',
            idempotencyKey: po.id,
          },
        });
        if (!existingCancelTask) {
          await tx.outboxTask.create({
            data: {
              tenantId: user.tenantId,
              topic: 'supplier.purchase_order.cancel',
              idempotencyKey: po.id,
              payload: {
                purchaseOrderId: po.id,
                supplierOrderNumber: po.supplierOrderNumber,
                reason,
              },
            },
          });
        }
        const deadCancelTask = existingCancelTask?.status === 'DEAD';
        results.push({
          purchaseOrderId: po.id,
          status: po.status,
          action: deadCancelTask ? 'REQUIRES_MANUAL' : 'CANCELLATION_PENDING',
          reason:
            deadCancelTask
              ? existingCancelTask?.lastError ?? '供应商取消失败，需人工处理'
              : '已创建供应商取消任务，外部采购单尚未确认取消',
        });
      }

      await this.recalculateOrder(tx, order.id);
    });

    const updated = await this.prisma.order.findUniqueOrThrow({
      where: { id: order.id },
      include: { purchaseOrders: true },
    });

    return {
      orderId: order.id,
      status: updated.status,
      idempotent: false,
      purchaseOrders: results,
    };
  }

  async listManualExceptions(user: AccessTokenPayload) {
    this.assertMerchant(user);
    const auditLogs = await this.prisma.auditLog.findMany({
      where: {
        tenantId: user.tenantId,
        action: { in: [...MANUAL_EXCEPTION_ACTIONS] },
      },
      orderBy: { createdAt: 'desc' },
      take: 100,
    });
    const deadTasks = await this.prisma.outboxTask.findMany({
      where: {
        tenantId: user.tenantId,
        status: 'DEAD',
        topic: {
          in: [
            'supplier.purchase_order.created',
            'supplier.purchase_order.cancel',
          ],
        },
      },
      orderBy: { updatedAt: 'desc' },
      take: 100,
    });
    return { auditLogs, deadTasks };
  }
}

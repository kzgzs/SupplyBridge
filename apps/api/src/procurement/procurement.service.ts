// SupplyBridge (c) 2026 www.djkz.top | 开发者: 微信 XTZDDJ / QQ 248197309 / admin@djkz.top
import {
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import type { AccessTokenPayload } from '../auth/auth.types';
import { RejectDto, ShipmentDto } from './dto/procurement.dto';
import { CancelPurchaseOrderDto } from '../orders/dto/cancel-order.dto';
import { FulfillmentStateService } from '../fulfillment/state-machine';
import { InventoryReservationService } from '../inventory/inventory-reservation.service';
import { AfterSalesService } from '../after-sales/after-sales.service';

type TransactionClient = Prisma.TransactionClient;

@Injectable()
export class ProcurementService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly states: FulfillmentStateService,
    private readonly inventoryReservations: InventoryReservationService,
    private readonly afterSales: AfterSalesService,
  ) {}

  private async getOwnedPo(user: AccessTokenPayload, id: string) {
    const po = await this.prisma.purchaseOrder.findFirst({
      where: { id, tenantId: user.tenantId },
      include: {
        supplier: { select: { id: true, name: true, code: true } },
        items: { include: { orderItem: { select: { id: true, skuId: true, salePrice: true, titleSnapshot: true } } } },
        shipments: true,
        order: {
          select: {
            id: true,
            orderNumber: true,
            status: true,
            externalOrderId: true,
            currency: true,
            shippingAddress: true,
          },
        },
      },
    });
    if (!po) throw new NotFoundException('采购单不存在或无权访问');
    if (user.role === 'SUPPLIER_USER' && po.supplierId !== user.supplierId) {
      throw new ForbiddenException('供应商只能访问分配给自己的采购单');
    }
    return po;
  }

  list(user: AccessTokenPayload) {
    return this.prisma.purchaseOrder.findMany({
      where: {
        tenantId: user.tenantId,
        ...(user.role === 'SUPPLIER_USER' ? { supplierId: user.supplierId ?? '__none__' } : {}),
      },
      include: { supplier: true, items: true, shipments: true },
      orderBy: { createdAt: 'desc' },
    });
  }

  get(user: AccessTokenPayload, id: string) {
    return this.getOwnedPo(user, id);
  }

  private assertSupplier(user: AccessTokenPayload): void {
    if (user.role !== 'SUPPLIER_USER') throw new ForbiddenException('仅供应商用户可执行该操作');
  }

  private assertMerchant(user: AccessTokenPayload): void {
    if (user.role !== 'MERCHANT_ADMIN' && user.role !== 'MERCHANT_STAFF') {
      throw new ForbiddenException('仅商家用户可执行该操作');
    }
  }

  private async syncOrderStatus(tx: TransactionClient, orderId: string): Promise<void> {
    const order = await tx.order.findUniqueOrThrow({
      where: { id: orderId },
      include: { purchaseOrders: { where: { isReplacement: false }, select: { status: true } } },
    });
    const poStatuses = order.purchaseOrders.map((po) => po.status);
    const terminal = new Set(['CANCELLED', 'REJECTED']);
    const activePurchases = poStatuses.filter((status) => !terminal.has(status));
    if (
      activePurchases.length > 0 &&
      activePurchases.length === poStatuses.length &&
      activePurchases.every((status) => status === 'RECEIVED')
    ) {
      this.states.assertOrderTransition(order.status, 'COMPLETED');
      await tx.order.update({ where: { id: orderId }, data: { status: 'COMPLETED' } });
      return;
    }

    const next = this.states.deriveOrderStatus(order.status, poStatuses);
    if (next && next !== order.status) {
      this.states.assertOrderTransition(order.status, next);
      await tx.order.update({ where: { id: orderId }, data: { status: next } });
    }
  }

  async accept(user: AccessTokenPayload, id: string) {
    this.assertSupplier(user);
    const po = await this.getOwnedPo(user, id);

    if (po.status === 'ACCEPTED') return po;
    this.states.assertOrderCanAcceptLateCallback(po.order.status);
    this.states.assertPurchaseOrderTransition(po.status, 'ACCEPTED');
    return this.prisma.$transaction(async (tx) => {
      const updated = await tx.purchaseOrder.update({
        where: { id },
        data: { status: 'ACCEPTED', acceptedAt: new Date(), statusReason: null },
      });
      await this.inventoryReservations.confirmForPurchaseOrder(tx, {
        tenantId: user.tenantId,
        purchaseOrderId: id,
        reason: '供应商确认接单',
        idempotencyKey: `${id}:accepted`,
      });
      return updated;
    });
  }

  async reject(user: AccessTokenPayload, id: string, dto: RejectDto) {
    this.assertSupplier(user);
    const po = await this.getOwnedPo(user, id);
    if (po.status === 'REJECTED') return po;

    this.states.assertOrderCanAcceptLateCallback(po.order.status);
    this.states.assertPurchaseOrderTransition(po.status, 'REJECTED');
    return this.prisma.$transaction(async (tx) => {
      const updated = await tx.purchaseOrder.update({
        where: { id },
        data: { status: 'REJECTED', statusReason: dto.reason ?? '供应商拒绝接单' },
      });
      await this.inventoryReservations.releaseForPurchaseOrder(tx, {
        tenantId: user.tenantId,
        purchaseOrderId: id,
        reason: dto.reason ?? '供应商拒绝接单',
        idempotencyKey: `${id}:rejected`,
      });
      await this.syncOrderStatus(tx, po.orderId);
      return updated;
    });
  }

  async ship(user: AccessTokenPayload, id: string, dto: ShipmentDto) {
    this.assertSupplier(user);
    const po = await this.getOwnedPo(user, id);

    if (po.status === 'SHIPPED' || po.status === 'RECEIVED') {
      const sameShipment = po.shipments.some(
        (shipment) => shipment.carrier === dto.carrier && shipment.trackingNumber === dto.trackingNumber,
      );
      if (sameShipment) return po;
      throw new ConflictException('采购单已发货，不能使用不同运单重复提交发货');
    }

    this.states.assertOrderCanAcceptLateCallback(po.order.status);
    this.states.assertPurchaseOrderTransition(po.status, 'SHIPPED');

    return this.prisma.$transaction(async (tx) => {
      try {
        await tx.shipment.create({
          data: {
            tenantId: user.tenantId,
            purchaseOrderId: po.id,
            carrier: dto.carrier,
            trackingNumber: dto.trackingNumber,
            status: 'SHIPPED',
            shippedAt: new Date(),
            payload: dto.payload as never,
          },
        });
      } catch (error) {
        if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
          throw new ConflictException('相同运单号已经存在');
        }
        throw error;
      }

      const updated = await tx.purchaseOrder.update({
        where: { id: po.id },
        data: { status: 'SHIPPED', shippedAt: new Date(), statusReason: null },
      });
      await tx.outboxTask.create({
        data: {
          tenantId: user.tenantId,
          topic: 'woocommerce.shipment.created',
          idempotencyKey: `${po.id}:${dto.trackingNumber}`,
          payload: {
            purchaseOrderId: po.id,
            externalOrderId: po.order.externalOrderId,
            carrier: dto.carrier,
            trackingNumber: dto.trackingNumber,
          },
        },
      });
      await this.syncOrderStatus(tx, po.orderId);
      return updated;
    });
  }

  async supplierCancel(
    user: AccessTokenPayload,
    id: string,
    dto: CancelPurchaseOrderDto,
  ) {
    this.assertSupplier(user);
    const po = await this.getOwnedPo(user, id);
    if (po.status === 'CANCELLED') return po;
    if (po.status === 'REJECTED') return po;

    const reason = dto.reason ?? '供应商取消采购单';
    const creationTask = await this.prisma.outboxTask.findFirst({
      where: {
        tenantId: user.tenantId,
        topic: 'supplier.purchase_order.created',
        idempotencyKey: po.id,
      },
    });
    if (creationTask?.status === 'ENQUEUED' && creationTask.externalCallStartedAt) {
      throw new ConflictException('供应商采购创建请求已发出或结果不明确，需先核实外部采购单');
    }

    this.states.assertPurchaseOrderTransition(po.status, 'CANCELLED');
    return this.prisma.$transaction(async (tx) => {
      const stopped = await tx.outboxTask.updateMany({
        where: {
          tenantId: user.tenantId,
          topic: 'supplier.purchase_order.created',
          idempotencyKey: po.id,
          status: { in: ['PENDING', 'ENQUEUED'] },
          externalCallStartedAt: null,
        },
        data: {
          status: 'DEAD',
          lastError: `供应商取消采购单：${reason}`,
          processedAt: new Date(),
        },
      });
      if (creationTask?.status === 'ENQUEUED' && stopped.count === 0) {
        throw new ConflictException('采购创建任务已开始执行，供应商取消被阻止');
      }
      const updated = await tx.purchaseOrder.update({
        where: { id },
        data: { status: 'CANCELLED', statusReason: reason },
      });
      await this.inventoryReservations.releaseForPurchaseOrder(tx, {
        tenantId: user.tenantId,
        purchaseOrderId: id,
        reason,
        idempotencyKey: `${id}:supplier-cancelled`,
      });
      await this.syncOrderStatus(tx, po.orderId);
      return updated;
    });
  }
  async approveManual(user: AccessTokenPayload, id: string) {
    this.assertMerchant(user);
    const po = await this.getOwnedPo(user, id);
    if (po.status === 'PENDING_ACCEPTANCE' || po.status === 'ACCEPTED') return po;

    this.states.assertPurchaseOrderTransition(po.status, 'PENDING_ACCEPTANCE');
    return this.prisma.$transaction(async (tx) => {
      const reservationResult = await this.inventoryReservations.reserveForPurchaseOrder(tx, {
        tenantId: user.tenantId,
        purchaseOrderId: id,
        reason: '人工审核通过，创建本地库存预留',
        idempotencyKey: `${id}:manual-approval`,
      }, { allowShortage: true });
      if (reservationResult.shortages.length > 0) {
        await tx.auditLog.create({
          data: {
            tenantId: user.tenantId,
            actorId: user.sub,
            action: 'purchase_order.manual_approved_without_reservation',
            resourceType: 'purchase_order',
            targetId: id,
            metadata: { shortages: reservationResult.shortages },
          },
        });
      }
      const updated = await tx.purchaseOrder.update({
        where: { id },
        data: {
          status: 'PENDING_ACCEPTANCE',
          statusReason: reservationResult.shortages[0] ?? null,
        },
      });

      await this.syncOrderStatus(tx, po.orderId);
      await tx.outboxTask.create({
        data: {
          tenantId: user.tenantId,
          topic: 'supplier.purchase_order.created',
          idempotencyKey: po.id,
          payload: {
            idempotencyKey: po.id,
            purchaseOrderId: po.id,
            supplierId: po.supplierId,
            tenantId: user.tenantId,
            currency: po.currency,
            items: po.items.map((item) => ({
              supplierProductId: item.supplierProductId,
              title: item.id,
              quantity: item.quantity,
              costPrice: item.costPrice.toFixed(4),
            })),
          },
        },
      });
      return updated;
    });
  }

  async receive(user: AccessTokenPayload, id: string) {
    this.assertMerchant(user);
    const po = await this.getOwnedPo(user, id);
    if (po.status === 'RECEIVED') return po;

    this.states.assertOrderCanAcceptLateCallback(po.order.status);
    this.states.assertPurchaseOrderTransition(po.status, 'RECEIVED');
    return this.prisma.$transaction(async (tx) => {
      await tx.shipment.updateMany({
        where: { purchaseOrderId: po.id, status: 'SHIPPED' },
        data: { status: 'IN_TRANSIT' },
      });
      const updated = await tx.purchaseOrder.update({
        where: { id },
        data: { status: 'RECEIVED' },
      });
      await this.syncOrderStatus(tx, po.orderId);
      if (updated.isReplacement && updated.afterSalesCaseId) {
        await this.afterSales.completeReplacementReceived(tx, user.sub, updated.id);
      }
      return updated;
    });
  }
}

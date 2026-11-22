// SupplyBridge (c) 2026 www.djkz.top | 开发者: 微信 XTZDDJ / QQ 248197309 / admin@djkz.top
import { BadRequestException, Injectable } from '@nestjs/common';
import {
  InventoryMovementType,
  Prisma,
  ReservationStatus,
  type InventoryReservation,
} from '@prisma/client';

type TransactionClient = Prisma.TransactionClient;

interface ReserveInput {
  tenantId: string;
  supplierProductId: string;
  skuId: string;
  orderId: string;
  orderItemId: string;
  quantity: number;
  reason?: string;
  idempotencyKey: string;
}

interface PurchaseOrderOperationInput {
  tenantId: string;
  purchaseOrderId: string;
  reason: string;
  idempotencyKey: string;
}

const ACTIVE_RESERVATION_STATUSES: ReservationStatus[] = [
  ReservationStatus.PENDING,
  ReservationStatus.CONFIRMED,
];

@Injectable()
export class InventoryReservationService {
  private async lockSupplierProduct(
    tx: TransactionClient,
    tenantId: string,
    supplierProductId: string,
  ): Promise<void> {
    const rows = await tx.$queryRaw<Array<{ id: string }>>`
      SELECT id
      FROM supplier_products
      WHERE id = ${supplierProductId}::uuid
        AND tenant_id = ${tenantId}::uuid
      FOR UPDATE
    `;
    if (rows.length === 0) {
      throw new BadRequestException('供货商品不存在或无权预留库存');
    }
  }

  async availableQuantity(
    tx: TransactionClient,
    tenantId: string,
    supplierProductId: string,
  ): Promise<number | null> {
    const snapshot = await tx.inventorySnapshot.findFirst({
      where: { tenantId, supplierProductId },
      orderBy: { observedAt: 'desc' },
      select: { quantity: true },
    });
    if (!snapshot) return null;

    const reserved = await tx.inventoryReservation.aggregate({
      where: {
        tenantId,
        supplierProductId,
        status: { in: ACTIVE_RESERVATION_STATUSES },
      },
      _sum: { quantity: true },
    });

    return snapshot.quantity - (reserved._sum.quantity ?? 0);
  }

  private async createMovement(
    tx: TransactionClient,
    input: {
      tenantId: string;
      supplierProductId: string;
      reservationId?: string;
      orderId?: string;
      purchaseOrderId?: string;
      type: InventoryMovementType;
      quantity: number;
      reason?: string;
      idempotencyKey: string;
    },
  ): Promise<void> {
    await tx.inventoryMovement.create({
      data: {
        tenantId: input.tenantId,
        supplierProductId: input.supplierProductId,
        reservationId: input.reservationId,
        orderId: input.orderId,
        purchaseOrderId: input.purchaseOrderId,
        type: input.type,
        quantity: input.quantity,
        reason: input.reason,
        idempotencyKey: input.idempotencyKey,
      },
    });
  }

  async reserve(
    tx: TransactionClient,
    input: ReserveInput,
  ): Promise<InventoryReservation> {
    const existing = await tx.inventoryReservation.findFirst({
      where: { tenantId: input.tenantId, idempotencyKey: input.idempotencyKey },
    });
    if (existing) return existing;

    await this.lockSupplierProduct(tx, input.tenantId, input.supplierProductId);
    const available = await this.availableQuantity(
      tx,
      input.tenantId,
      input.supplierProductId,
    );

    if (available === null) {
      throw new BadRequestException('没有供应商库存快照，不能创建本地预留');
    }
    if (available < input.quantity) {
      throw new BadRequestException(
        `本地可分配库存不足：需要 ${input.quantity}，剩余 ${available}`,
      );
    }

    const reservation = await tx.inventoryReservation.create({
      data: {
        tenantId: input.tenantId,
        supplierProductId: input.supplierProductId,
        skuId: input.skuId,
        orderId: input.orderId,
        orderItemId: input.orderItemId,
        quantity: input.quantity,
        status: ReservationStatus.PENDING,
        idempotencyKey: input.idempotencyKey,
        reason: input.reason,
      },
    });

    await this.createMovement(tx, {
      tenantId: input.tenantId,
      supplierProductId: input.supplierProductId,
      reservationId: reservation.id,
      orderId: input.orderId,
      type: InventoryMovementType.RESERVE,
      quantity: input.quantity,
      reason: input.reason,
      idempotencyKey: `${input.idempotencyKey}:reserve`,
    });

    return reservation;
  }

  async reserveForPurchaseOrder(
    tx: TransactionClient,
    input: PurchaseOrderOperationInput,
    options?: { allowShortage?: boolean },
  ): Promise<{ reserved: number; shortages: string[] }> {
    const purchaseOrder = await tx.purchaseOrder.findUniqueOrThrow({
      where: { id: input.purchaseOrderId, tenantId: input.tenantId },
      include: { items: { include: { orderItem: { select: { skuId: true } } } } },
    });

    let reserved = 0;
    const shortages: string[] = [];
    for (const item of purchaseOrder.items) {
      const activeReservation = await tx.inventoryReservation.findFirst({
        where: {
          tenantId: input.tenantId,
          orderItemId: item.orderItemId,
          supplierProductId: item.supplierProductId,
          status: { in: ACTIVE_RESERVATION_STATUSES },
          OR: [{ purchaseOrderId: null }, { purchaseOrderId: input.purchaseOrderId }],
        },
      });
      if (activeReservation) {
        if (activeReservation.purchaseOrderId !== input.purchaseOrderId) {
          await tx.inventoryReservation.update({
            where: { id: activeReservation.id },
            data: { purchaseOrderId: input.purchaseOrderId },
          });
        }
        reserved += 1;
        continue;
      }
      try {
        const reservation = await this.reserve(tx, {
          tenantId: input.tenantId,
          supplierProductId: item.supplierProductId,
          skuId: item.orderItem.skuId,
          orderId: purchaseOrder.orderId,
          orderItemId: item.orderItemId,
          quantity: item.quantity,
          reason: input.reason,
          idempotencyKey: `${input.purchaseOrderId}:manual:${item.orderItemId}`,
        });
        await tx.inventoryReservation.update({
          where: { id: reservation.id },
          data: { purchaseOrderId: input.purchaseOrderId },
        });
        reserved += 1;
      } catch (error) {
        if (!options?.allowShortage || !(error instanceof BadRequestException)) throw error;
        shortages.push(String((error as { message?: string }).message ?? error));
      }
    }

    return { reserved, shortages };
  }

  async markSubmittedForPurchaseOrder(
    tx: TransactionClient,
    input: PurchaseOrderOperationInput,
  ): Promise<number> {
    const result = await tx.inventoryReservation.updateMany({
      where: {
        tenantId: input.tenantId,
        purchaseOrderId: input.purchaseOrderId,
        status: ReservationStatus.PENDING,
        submittedAt: null,
      },
      data: { submittedAt: new Date() },
    });
    return result.count;
  }

  async releaseUnlinkedForOrder(
    tx: TransactionClient,
    input: {
      tenantId: string;
      orderId: string;
      reason: string;
      idempotencyKey: string;
    },
  ): Promise<void> {
    const reservations = await tx.inventoryReservation.findMany({
      where: {
        tenantId: input.tenantId,
        orderId: input.orderId,
        purchaseOrderId: null,
        status: { in: ACTIVE_RESERVATION_STATUSES },
      },
    });

    for (const reservation of reservations) {
      await tx.inventoryReservation.update({
        where: { id: reservation.id },
        data: { status: ReservationStatus.RELEASED, releasedAt: new Date() },
      });
      await this.createMovement(tx, {
        tenantId: input.tenantId,
        supplierProductId: reservation.supplierProductId,
        reservationId: reservation.id,
        orderId: reservation.orderId,
        type: InventoryMovementType.RELEASE,
        quantity: -reservation.quantity,
        reason: input.reason,
        idempotencyKey: `${input.idempotencyKey}:${reservation.id}`,
      });
    }
  }

  async linkToPurchaseOrder(
    tx: TransactionClient,
    input: {
      tenantId: string;
      orderId: string;
      purchaseOrderId: string;
      orderItemIds: string[];
    },
  ): Promise<void> {
    await tx.inventoryReservation.updateMany({
      where: {
        tenantId: input.tenantId,
        orderId: input.orderId,
        orderItemId: { in: input.orderItemIds },
        purchaseOrderId: null,
      },
      data: { purchaseOrderId: input.purchaseOrderId },
    });
  }

  async confirmForPurchaseOrder(
    tx: TransactionClient,
    input: PurchaseOrderOperationInput,
  ): Promise<number> {
    const reservations = await tx.inventoryReservation.findMany({
      where: {
        tenantId: input.tenantId,
        purchaseOrderId: input.purchaseOrderId,
      },
    });

    let changed = 0;
    for (const reservation of reservations) {
      if (reservation.status !== ReservationStatus.PENDING) continue;

      await tx.inventoryReservation.update({
        where: { id: reservation.id },
        data: {
          status: ReservationStatus.CONFIRMED,
          confirmedAt: new Date(),
        },
      });
      await this.createMovement(tx, {
        tenantId: input.tenantId,
        supplierProductId: reservation.supplierProductId,
        reservationId: reservation.id,
        orderId: reservation.orderId,
        purchaseOrderId: input.purchaseOrderId,
        type: InventoryMovementType.CONFIRM,
        quantity: 0,
        reason: input.reason,
        idempotencyKey: `${reservation.id}:confirm`,
      });
      changed += 1;
    }

    return changed;
  }

  async expire(
    tx: TransactionClient,
    input: {
      tenantId: string;
      reservationId: string;
      reason: string;
      idempotencyKey: string;
    },
  ): Promise<boolean> {
    const result = await tx.inventoryReservation.updateMany({
      where: {
        id: input.reservationId,
        tenantId: input.tenantId,
        status: ReservationStatus.PENDING,
        submittedAt: null,
      },
      data: {
        status: ReservationStatus.EXPIRED,
        releasedAt: new Date(),
        reason: input.reason,
      },
    });
    if (result.count === 0) return false;

    await this.createMovement(tx, {
      tenantId: input.tenantId,
      supplierProductId: (
        await tx.inventoryReservation.findUniqueOrThrow({
          where: { id: input.reservationId },
          select: { supplierProductId: true },
        })
      ).supplierProductId,
      reservationId: input.reservationId,
      type: InventoryMovementType.EXPIRE,
      quantity: -(
        await tx.inventoryReservation.findUniqueOrThrow({
          where: { id: input.reservationId },
          select: { quantity: true },
        })
      ).quantity,
      reason: input.reason,
      idempotencyKey: input.idempotencyKey,
    });
    return true;
  }

  async releaseForPurchaseOrder(
    tx: TransactionClient,
    input: PurchaseOrderOperationInput,
  ): Promise<number> {
    const reservations = await tx.inventoryReservation.findMany({
      where: {
        tenantId: input.tenantId,
        purchaseOrderId: input.purchaseOrderId,
        status: { in: ACTIVE_RESERVATION_STATUSES },
      },
    });

    let released = 0;
    for (const reservation of reservations) {
      await tx.inventoryReservation.update({
        where: { id: reservation.id },
        data: { status: ReservationStatus.RELEASED, releasedAt: new Date() },
      });
      await this.createMovement(tx, {
        tenantId: input.tenantId,
        supplierProductId: reservation.supplierProductId,
        reservationId: reservation.id,
        orderId: reservation.orderId,
        purchaseOrderId: input.purchaseOrderId,
        type: InventoryMovementType.RELEASE,
        quantity: -reservation.quantity,
        reason: input.reason,
        idempotencyKey: `${input.idempotencyKey}:${reservation.id}`,
      });
      released += reservation.quantity;
    }

    return released;
  }
}

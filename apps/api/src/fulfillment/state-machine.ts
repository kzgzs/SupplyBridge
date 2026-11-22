// SupplyBridge (c) 2026 www.djkz.top | 开发者: 微信 XTZDDJ / QQ 248197309 / admin@djkz.top
import { BadRequestException, ConflictException, Injectable } from '@nestjs/common';
import {
  OrderStatus,
  PurchaseOrderStatus,
  ShipmentStatus,
} from '@prisma/client';

export const ORDER_TRANSITIONS: Record<OrderStatus, OrderStatus[]> = {
  PENDING: ['PAID', 'PROCESSING', 'CANCELLED'],
  PAID: ['PROCESSING', 'CANCELLED', 'REFUNDED'],
  PROCESSING: ['PARTIALLY_DISPATCHED', 'DISPATCHED', 'CANCELLED', 'REFUNDED'],
  PARTIALLY_DISPATCHED: ['DISPATCHED', 'CANCELLED', 'REFUNDED'],
  DISPATCHED: ['SHIPPED', 'COMPLETED', 'REFUNDED'],
  SHIPPED: ['COMPLETED', 'REFUNDED'],
  COMPLETED: ['REFUNDED'],
  CANCELLED: [],
  REFUNDED: [],
};

export const PO_TRANSITIONS: Record<PurchaseOrderStatus, PurchaseOrderStatus[]> = {
  DRAFT: ['PENDING_ACCEPTANCE', 'MANUAL_REVIEW', 'CANCELLED'],
  PENDING_ACCEPTANCE: ['ACCEPTED', 'SHIPPED', 'REJECTED', 'CANCELLED', 'FAILED'],
  MANUAL_REVIEW: ['PENDING_ACCEPTANCE', 'REJECTED', 'CANCELLED'],
  ACCEPTED: ['SHIPPED', 'REJECTED', 'CANCELLED'],
  SHIPPED: ['RECEIVED'],
  RECEIVED: [],
  REJECTED: [],
  FAILED: ['PENDING_ACCEPTANCE', 'ACCEPTED', 'SHIPPED', 'REJECTED', 'CANCELLED'],
  CANCELLED: [],
};

export const SHIPMENT_TRANSITIONS: Record<ShipmentStatus, ShipmentStatus[]> = {
  PENDING: ['SHIPPED'],
  SHIPPED: ['IN_TRANSIT', 'DELIVERED'],
  IN_TRANSIT: ['DELIVERED'],
  DELIVERED: [],
};

export type StateTransitionResult<T extends string> =
  | { changed: true; from: T; to: T }
  | { changed: false; current: T; idempotent: true };

@Injectable()
export class FulfillmentStateService {
  canTransition<T extends string>(table: Record<T, T[]>, from: T, to: T): boolean {
    return from === to || table[from].includes(to);
  }

  assertTransition<T extends string>(table: Record<T, T[]>, from: T, to: T): void {
    if (from === to) return;
    if (!table[from].includes(to)) {
      throw new BadRequestException(`非法状态流转：${from} -> ${to}`);
    }
  }

  assertOrderTransition(from: OrderStatus, to: OrderStatus): void {
    this.assertTransition(ORDER_TRANSITIONS, from, to);
  }

  assertPurchaseOrderTransition(from: PurchaseOrderStatus, to: PurchaseOrderStatus): void {
    this.assertTransition(PO_TRANSITIONS, from, to);
  }

  assertShipmentTransition(from: ShipmentStatus, to: ShipmentStatus): void {
    this.assertTransition(SHIPMENT_TRANSITIONS, from, to);
  }

  /** 已取消订单不允许迟到的接单、拒单、发货、收货等履约回调改变采购单状态。 */
  assertOrderCanAcceptLateCallback(orderStatus: OrderStatus): void {
    if (orderStatus === 'CANCELLED') {
      throw new ConflictException('订单已取消，迟到的履约回调不能改变采购单状态');
    }
  }

  deriveOrderStatus(
    current: OrderStatus,
    poStatuses: PurchaseOrderStatus[],
  ): OrderStatus | null {
    const failed = new Set<PurchaseOrderStatus>(['CANCELLED', 'REJECTED']);
    const active = poStatuses.filter((status) => !failed.has(status));
    if (active.length === 0) return 'CANCELLED';

    const shippedOrReceived = active.filter(
      (status) => status === 'SHIPPED' || status === 'RECEIVED',
    );
    const hasFailure = poStatuses.some((status) => failed.has(status));
    const inProgress = active.some(
      (status) =>
        status === 'DRAFT' ||
        status === 'PENDING_ACCEPTANCE' ||
        status === 'MANUAL_REVIEW' ||
        status === 'ACCEPTED' ||
        status === 'FAILED',
    );

    if (shippedOrReceived.length > 0 && (inProgress || hasFailure)) {
      return 'PARTIALLY_DISPATCHED';
    }
    if (shippedOrReceived.length === active.length) return 'DISPATCHED';

    if (
      current === 'PAID' &&
      active.some(
        (status) =>
          status === 'PENDING_ACCEPTANCE' ||
          status === 'ACCEPTED' ||
          status === 'MANUAL_REVIEW',
      )
    ) {
      return 'PROCESSING';
    }
    return null;
  }
}

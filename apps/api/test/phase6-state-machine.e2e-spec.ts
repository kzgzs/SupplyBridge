// SupplyBridge (c) 2026 www.djkz.top | 开发者: 微信 XTZDDJ / QQ 248197309 / admin@djkz.top
// REBUILT (Route B) — 依据 fulfillment/state-machine.ts（镜像原件，第6阶段）。原文件事故清零。
// 验证订单/采购单/物流状态机流转、幂等、派生状态与已取消订单迟到回调拒绝。
import { describe, expect, it } from 'vitest';
import { BadRequestException, ConflictException } from '@nestjs/common';
import { FulfillmentStateService, ORDER_TRANSITIONS, PO_TRANSITIONS, SHIPMENT_TRANSITIONS } from '../src/fulfillment/state-machine';

const svc = new FulfillmentStateService();

describe('第6阶段 履约状态机', () => {
  it('合法订单流转放行', () => {
    expect(() => svc.assertOrderTransition('PAID', 'PROCESSING')).not.toThrow();
    expect(() => svc.assertOrderTransition('PROCESSING', 'PARTIALLY_DISPATCHED')).not.toThrow();
    expect(() => svc.assertOrderTransition('DISPATCHED', 'COMPLETED')).not.toThrow();
  });

  it('非法订单流转抛 BadRequest', () => {
    expect(() => svc.assertOrderTransition('PENDING', 'COMPLETED')).toThrow(BadRequestException);
    expect(() => svc.assertOrderTransition('CANCELLED', 'PAID')).toThrow(BadRequestException);
  });

  it('同态流转幂等放行', () => {
    expect(svc.canTransition(ORDER_TRANSITIONS, 'PAID', 'PAID')).toBe(true);
    expect(() => svc.assertOrderTransition('SHIPPED', 'SHIPPED')).not.toThrow();
  });

  it('终态不可再流转', () => {
    expect(ORDER_TRANSITIONS.CANCELLED).toEqual([]);
    expect(ORDER_TRANSITIONS.REFUNDED).toEqual([]);
    expect(PO_TRANSITIONS.RECEIVED).toEqual([]);
    expect(PO_TRANSITIONS.REJECTED).toEqual([]);
    expect(SHIPMENT_TRANSITIONS.DELIVERED).toEqual([]);
  });

  it('采购单 MANUAL_REVIEW 可回到 PENDING_ACCEPTANCE', () => {
    expect(() => svc.assertPurchaseOrderTransition('MANUAL_REVIEW', 'PENDING_ACCEPTANCE')).not.toThrow();
    expect(() => svc.assertPurchaseOrderTransition('MANUAL_REVIEW', 'SHIPPED')).toThrow(BadRequestException);
  });

  it('FAILED 采购单可恢复重试', () => {
    expect(() => svc.assertPurchaseOrderTransition('FAILED', 'PENDING_ACCEPTANCE')).not.toThrow();
    expect(() => svc.assertPurchaseOrderTransition('FAILED', 'ACCEPTED')).not.toThrow();
  });

  it('物流状态机 PENDING->SHIPPED->IN_TRANSIT->DELIVERED', () => {
    expect(() => svc.assertShipmentTransition('PENDING', 'SHIPPED')).not.toThrow();
    expect(() => svc.assertShipmentTransition('SHIPPED', 'IN_TRANSIT')).not.toThrow();
    expect(() => svc.assertShipmentTransition('IN_TRANSIT', 'DELIVERED')).not.toThrow();
    expect(() => svc.assertShipmentTransition('PENDING', 'DELIVERED')).toThrow(BadRequestException);
  });

  it('已取消订单拒绝迟到履约回调', () => {
    expect(() => svc.assertOrderCanAcceptLateCallback('CANCELLED')).toThrow(ConflictException);
    expect(() => svc.assertOrderCanAcceptLateCallback('PROCESSING')).not.toThrow();
  });

  it('deriveOrderStatus：全部失败采购单 -> CANCELLED', () => {
    expect(svc.deriveOrderStatus('PROCESSING', ['CANCELLED', 'REJECTED'])).toBe('CANCELLED');
  });

  it('deriveOrderStatus：部分发货 -> PARTIALLY_DISPATCHED', () => {
    expect(svc.deriveOrderStatus('PROCESSING', ['SHIPPED', 'ACCEPTED'])).toBe('PARTIALLY_DISPATCHED');
    expect(svc.deriveOrderStatus('PROCESSING', ['SHIPPED', 'REJECTED'])).toBe('PARTIALLY_DISPATCHED');
  });

  it('deriveOrderStatus：全部发货/收货 -> DISPATCHED', () => {
    expect(svc.deriveOrderStatus('PROCESSING', ['SHIPPED', 'RECEIVED'])).toBe('DISPATCHED');
  });

  it('deriveOrderStatus：PAID 且有活跃采购单 -> PROCESSING', () => {
    expect(svc.deriveOrderStatus('PAID', ['PENDING_ACCEPTANCE'])).toBe('PROCESSING');
    expect(svc.deriveOrderStatus('PAID', ['ACCEPTED'])).toBe('PROCESSING');
  });

  it('deriveOrderStatus：无需变更返回 null', () => {
    expect(svc.deriveOrderStatus('PROCESSING', ['DRAFT'])).toBeNull();
  });
});

// SupplyBridge (c) 2026 www.djkz.top | 开发者: 微信 XTZDDJ / QQ 248197309 / admin@djkz.top
// REBUILT (Route B): covers after-sales-display.ts restored from acceptance-image chunk.
import { describe, expect, it } from 'vitest';
import {
  afterSalesStatusLabel, afterSalesTypeLabel, canComplete, canReceiveReturn, canRegisterShipment,
  canReview, formatAmount, responsibilityLabel, validateApplication, wooSyncStatusLabel,
} from './after-sales-display';

describe('标签映射', () => {
  it('类型/状态/责任/同步状态中文映射与缺省', () => {
    expect(afterSalesTypeLabel('REFUND')).toBe('退款');
    expect(afterSalesTypeLabel(undefined)).toBe('未提供');
    expect(afterSalesStatusLabel('AWAITING_SUPPLIER')).toBe('等待供应商处理');
    expect(responsibilityLabel('SUPPLIER')).toBe('供应商责任');
    expect(wooSyncStatusLabel('REFUND_RECORD_CREATED')).toBe('WooCommerce退款记录已创建');
    expect(wooSyncStatusLabel(null)).toBe('未提供');
  });
  it('金额格式化保留两位并处理空值', () => {
    expect(formatAmount('12.5')).toBe('¥12.50');
    expect(formatAmount(null)).toBe('未提供');
    expect(formatAmount('abc')).toBe('未提供');
  });
});
describe('状态门禁', () => {
  it('仅 REQUESTED 可审核', () => {
    expect(canReview('REQUESTED')).toBe(true);
    expect(canReview('APPROVED')).toBe(false);
  });
  it('登记物流/收退货/完成的状态集合', () => {
    expect(canRegisterShipment('APPROVED')).toBe(true);
    expect(canRegisterShipment('COMPLETED')).toBe(false);
    expect(canReceiveReturn('AWAITING_RETURN')).toBe(true);
    expect(canComplete('AWAITING_SUPPLIER')).toBe(false);
    expect(canComplete('RETURN_RECEIVED')).toBe(true);
  });
});
describe('申请校验', () => {
  const item = (over: any = {}) => ({ quantity: 1, maxQuantity: 2, refundAmount: 5, maxRefundAmount: 10, ...over });
  it('原因必填', () => {
    expect(validateApplication('REFUND', '  ', [item()])).toBe('请输入售后原因');
  });
  it('至少选择一个商品', () => {
    expect(validateApplication('REFUND', '坏了', [])).toBe('请至少选择一个订单商品');
  });
  it('数量必须为正整数且不超过可申请数量', () => {
    expect(validateApplication('REFUND', '坏了', [item({ quantity: 0 })])).toContain('大于 0');
    expect(validateApplication('REFUND', '坏了', [item({ quantity: 1.5 })])).toContain('整数');
    expect(validateApplication('REFUND', '坏了', [item({ quantity: 3 })])).toContain('可申请数量');
  });
  it('非换货必须填写合法退款金额且不超过上限', () => {
    expect(validateApplication('REFUND', '坏了', [item({ refundAmount: null })])).toBe('请输入退款金额');
    expect(validateApplication('REFUND', '坏了', [item({ refundAmount: -1 })])).toContain('负数');
    expect(validateApplication('REFUND', '坏了', [item({ refundAmount: 11 })])).toContain('可退款金额');
  });
  it('换货不校验退款金额', () => {
    expect(validateApplication('EXCHANGE', '换货', [item({ refundAmount: null })])).toBeNull();
  });
  it('合法申请通过', () => {
    expect(validateApplication('RETURN', '退货', [item()])).toBeNull();
  });
});

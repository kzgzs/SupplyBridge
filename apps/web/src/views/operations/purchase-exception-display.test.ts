// SupplyBridge (c) 2026 www.djkz.top | 开发者: 微信 XTZDDJ / QQ 248197309 / admin@djkz.top
import { describe, expect, it } from 'vitest';
import { canManualReview, formatExceptionStatus } from './purchase-exception-display';

describe('采购异常展示工具', () => {
  it('格式化异常状态', () => {
    expect(formatExceptionStatus('MANUAL_REVIEW')).toBe('MANUAL_REVIEW');
    expect(formatExceptionStatus(null)).toBe('UNKNOWN');
  });

  it('仅平台管理员可人工核实', () => {
    expect(canManualReview('PLATFORM_ADMIN')).toBe(true);
    expect(canManualReview('MERCHANT_ADMIN')).toBe(false);
    expect(canManualReview('SUPPLIER_USER')).toBe(false);
  });
});

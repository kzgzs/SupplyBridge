// SupplyBridge (c) 2026 www.djkz.top | 开发者: 微信 XTZDDJ / QQ 248197309 / admin@djkz.top
// REBUILT (Route B): covers recheck-display.ts restored from acceptance-image chunk.
import { describe, expect, it } from 'vitest';
import {
  comparisonResultLabel, detailsOf, externalStatusLabel, isComparisonResult, isExternalStatus,
  localStatusOf, mismatchReasonOf, normalizedStageLabel, normalizedStageOf, recheckResultOf,
  supplierOrderNumberOf, verificationSourceLabel, verificationSourceOf,
} from './recheck-display';

describe('details 解析与白名单', () => {
  it('非对象 details 返回 null', () => {
    expect(detailsOf({ details: [] } as any)).toBeNull();
    expect(detailsOf({ details: 'x' } as any)).toBeNull();
    expect(detailsOf({ details: { a: 1 } } as any)).toEqual({ a: 1 });
  });
  it('比较结果/外部状态白名单校验', () => {
    expect(isComparisonResult('MATCH')).toBe(true);
    expect(isComparisonResult('BOGUS')).toBe(false);
    expect(isExternalStatus('SHIPPED')).toBe(true);
    expect(isExternalStatus('PAID')).toBe(false);
  });
  it('recheckResult 优先 details 并回退 comparison.result，非法值返回 null', () => {
    expect(recheckResultOf({ details: { recheckResult: 'MISMATCH' } } as any)).toBe('MISMATCH');
    expect(recheckResultOf({ details: { comparison: { result: 'MATCH' } } } as any)).toBe('MATCH');
    expect(recheckResultOf({ details: { recheckResult: 'BOGUS' } } as any)).toBeNull();
  });
});
describe('证据字段回退', () => {
  it('本地状态回退到采购单状态', () => {
    expect(localStatusOf({ details: { comparison: { localStatus: 'SUBMITTED' } } } as any, 'CREATED')).toBe('SUBMITTED');
    expect(localStatusOf({} as any, 'CREATED')).toBe('CREATED');
    expect(localStatusOf({} as any, null)).toBeNull();
  });
  it('来源/阶段/单号/差异原因取值', () => {
    const v = { details: { source: 'FORCE_RECHECK', normalizedStage: 'ORDER_SHIPPED', supplierOrderNumber: 'X1', mismatch: { reason: '状态滞后' } }, method: 'AUTO_QUERY' } as any;
    expect(verificationSourceOf(v)).toBe('FORCE_RECHECK');
    expect(normalizedStageOf(v)).toBe('ORDER_SHIPPED');
    expect(supplierOrderNumberOf(v)).toBe('X1');
    expect(mismatchReasonOf(v)).toBe('状态滞后');
    expect(verificationSourceOf({ method: 'MANUAL' } as any)).toBe('MANUAL');
  });
});
describe('展示文案', () => {
  it('外部状态优先于 result', () => {
    expect(externalStatusLabel({ details: { externalStatus: 'SHIPPED' }, result: 'ACCEPTED' } as any)).toBe('供应商已发货');
    expect(externalStatusLabel({ result: 'REJECTED' } as any)).toBe('供应商已拒单');
    expect(externalStatusLabel({} as any)).toBe('未提供');
  });
  it('比较结果/阶段/来源中文映射', () => {
    expect(comparisonResultLabel('UNREADABLE')).toBe('外部状态无法读取');
    expect(normalizedStageLabel('ORDER_ACCEPTED')).toBe('供应商已接单');
    expect(verificationSourceLabel('FORCE_RECHECK')).toBe('强制核实');
    expect(verificationSourceLabel(undefined)).toBe('未提供');
  });
});

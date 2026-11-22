// SupplyBridge (c) 2026 www.djkz.top | 开发者: 微信 XTZDDJ / QQ 248197309 / admin@djkz.top
// REBUILT (Route B) — 依据 connectors/purchase-recovery.policy.ts（镜像原件）。原文件事故清零。采购存在性判定单元测试。
import { describe, expect, it } from 'vitest';
import { decidePurchaseExistence } from '../src/connectors/purchase-recovery.policy';
import type { ConnectorOperationResult, PurchaseOrderExistenceRecord } from '../src/connectors/connector-sdk';

const rec = (over: Partial<PurchaseOrderExistenceRecord> = {}): PurchaseOrderExistenceRecord => ({
  exists: false, checkedAt: '2026-01-01T00:00:00Z', ...over,
});
const supported = (data: PurchaseOrderExistenceRecord): ConnectorOperationResult<PurchaseOrderExistenceRecord> => ({ status: 'supported', data });

describe('采购存在性判定（未知结果不伪造）', () => {
  it('已存在则复用', () => {
    const d = decidePurchaseExistence(supported(rec({ exists: true, supplierOrderNumber: 'PO-1' })));
    expect(d.action).toBe('use_existing');
  });

  it('确认不存在可创建', () => {
    const d = decidePurchaseExistence(supported(rec({ exists: false, reason: 'NOT_FOUND' })));
    expect(d.action).toBe('can_create');
  });

  it('暂时查不到阻塞且可重试', () => {
    const d = decidePurchaseExistence(supported(rec({ exists: false, reason: 'TEMPORARILY_NOT_FOUND' })));
    expect(d).toMatchObject({ action: 'blocked', retryable: true, code: 'TEMPORARILY_NOT_FOUND' });
  });

  it('模糊错误码（TIMEOUT/NETWORK/UNKNOWN）阻塞可重试', () => {
    for (const code of ['TIMEOUT', 'NETWORK_ERROR', 'UNKNOWN', 'SYSTEM_ERROR', 'RATE_LIMITED'] as const) {
      const d = decidePurchaseExistence({ status: 'failed', code, error: 'x', retryable: true });
      expect(d).toMatchObject({ action: 'blocked', retryable: true, code });
    }
  });

  it('明确错误码（UNAUTHORIZED/INVALID_REQUEST）阻塞不可重试', () => {
    for (const code of ['UNAUTHORIZED', 'INVALID_REQUEST'] as const) {
      const d = decidePurchaseExistence({ status: 'failed', code, error: 'x', retryable: false });
      expect(d).toMatchObject({ action: 'blocked', retryable: false, code });
    }
  });

  it('unsupported 阻塞不可重试', () => {
    const d = decidePurchaseExistence({ status: 'unsupported', code: 'UNSUPPORTED', error: 'x', retryable: false });
    expect(d).toMatchObject({ action: 'blocked', retryable: false });
  });
});

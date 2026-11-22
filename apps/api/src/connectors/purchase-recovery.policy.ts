// SupplyBridge (c) 2026 www.djkz.top | 开发者: 微信 XTZDDJ / QQ 248197309 / admin@djkz.top
import type {
  ConnectorOperationResult,
  PurchaseOrderExistenceRecord,
} from './connector-sdk';
import { isAmbiguousConnectorCode } from './connector-sdk';

export type PurchaseExistenceDecision =
  | { action: 'use_existing'; record: PurchaseOrderExistenceRecord }
  | { action: 'can_create'; record: PurchaseOrderExistenceRecord }
  | { action: 'blocked'; retryable: boolean; code: string; error: string };

export function decidePurchaseExistence(
  result: ConnectorOperationResult<PurchaseOrderExistenceRecord>,
): PurchaseExistenceDecision {
  if (result.status === 'supported') {
    if (result.data.exists) {
      return { action: 'use_existing', record: result.data };
    }
    if (result.data.reason === 'TEMPORARILY_NOT_FOUND') {
      return {
        action: 'blocked',
        retryable: true,
        code: 'TEMPORARILY_NOT_FOUND',
        error: '供应商暂时查询不到采购单，等待延迟复核',
      };
    }
    return {
      action: 'can_create',
      record: { ...result.data, reason: result.data.reason ?? 'NOT_FOUND' },
    };
  }

  const retryable = result.status === 'failed' && isAmbiguousConnectorCode(result.code);
  return { action: 'blocked', retryable, code: result.code, error: result.error };
}

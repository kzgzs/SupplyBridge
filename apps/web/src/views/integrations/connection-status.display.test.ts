// SupplyBridge (c) 2026 www.djkz.top | 开发者: 微信 XTZDDJ / QQ 248197309 / admin@djkz.top
// REBUILT (Route B): covers connection-status.display.ts restored from acceptance-image chunk.
import { describe, expect, it } from 'vitest';
import {
  accountScopeLabel, accountStatusLabel, gateRowsFor, gateStateLabel, gateStateTagType,
  hasEncryptedCredentials, isTenantAggregate, liveProcurementLabel,
} from './connection-status.display';

describe('门禁状态展示', () => {
  it('已知状态映射中文标签与标签色', () => {
    expect(gateStateLabel('MOCK')).toBe('MOCK 本地执行');
    expect(gateStateTagType('TAMPERED_MODE_FAIL_CLOSED')).toBe('danger');
    expect(gateStateTagType('UNKNOWN_STATE')).toBe('info');
    expect(gateStateLabel('UNKNOWN_STATE')).toBe('UNKNOWN_STATE');
  });
  it('真实采购开关文案', () => {
    expect(liveProcurementLabel(false)).toContain('未启用');
    expect(liveProcurementLabel(true)).toBe('已启用');
  });
});
describe('逐店展示', () => {
  it('租户聚合返回全部商店行，不静默取第一家', () => {
    const gate: any = { scope: 'TENANT_AGGREGATE', stores: [{ storeId: 's1' }, { storeId: 's2' }] };
    expect(isTenantAggregate(gate)).toBe(true);
    expect(gateRowsFor(gate)).toHaveLength(2);
  });
  it('单店门禁返回自身一行', () => {
    const gate: any = { scope: 'STORE', storeId: 's1', state: 'MOCK' };
    expect(gateRowsFor(gate)).toHaveLength(1);
  });
});
describe('凭据泄露防护', () => {
  it('响应携带 encryptedCredentials 即判定泄露', () => {
    expect(hasEncryptedCredentials({ encryptedCredentials: 'x' } as any)).toBe(true);
    expect(hasEncryptedCredentials({ id: 'a' } as any)).toBe(false);
  });
});
describe('账号作用域/状态', () => {
  it('商店级账号展示绑定商店前缀', () => {
    expect(accountScopeLabel({ storeId: 'abcdefgh1234' } as any)).toContain('abcdefgh');
    expect(accountScopeLabel({ storeId: null, sharedAcrossStores: true } as any)).toContain('已允许跨商店共享');
    expect(accountScopeLabel({ storeId: null, sharedAcrossStores: false } as any)).toContain('未开启跨商店共享');
  });
  it('账号状态中文映射', () => {
    expect(accountStatusLabel('ACTIVE')).toBe('有效');
    expect(accountStatusLabel('REVOKED')).toBe('已解除授权');
  });
});

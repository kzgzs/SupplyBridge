// SupplyBridge (c) 2026 www.djkz.top | 开发者: 微信 XTZDDJ / QQ 248197309 / admin@djkz.top
// 连接状态页展示辅助测试：账号脱敏与状态文案。
import { describe, expect, it } from 'vitest';
import {
  accountScopeLabel, accountStatusLabel, hasEncryptedCredentials,
} from './connection-status.display';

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
// SupplyBridge (c) 2026 www.djkz.top | 开发者: 微信 XTZDDJ / QQ 248197309 / admin@djkz.top
// REBUILT (Route B): covers alibaba-binding.display.ts restored from acceptance-image chunk.
import { describe, expect, it } from 'vitest';
import {
  accountOptionLabel, bindingHealth, canManageBindings, defaultAccountCandidates,
  deleteBindingConfirmText, isBindingFormComplete, sharedScopeImpactText, truncatedGroups,
  truncationText, usableAccountsForStore, type BindingAccount,
} from './alibaba-binding.display';

const acc = (over: Partial<BindingAccount> = {}): BindingAccount => ({
  id: 'a1', status: 'ACTIVE', isExpired: false, expiresAt: null, updatedAt: '', storeId: null,
  sharedAcrossStores: false, maskedLabel: 'app****key', ...over,
});
const binding = (over: any = {}) => ({
  id: 'b1', storeId: 's1', supplierId: 'sup1', integrationAccountId: 'a1', updatedAt: '',
  store: { id: 's1', name: '商店A' }, supplier: { id: 'sup1', name: '供应商A' },
  account: acc({ usable: true }), ...over,
});

describe('canManageBindings', () => {
  it('仅 MERCHANT_ADMIN 可管理', () => {
    expect(canManageBindings('MERCHANT_ADMIN')).toBe(true);
    expect(canManageBindings('MERCHANT_USER')).toBe(false);
    expect(canManageBindings(undefined)).toBe(false);
  });
});
describe('usableAccountsForStore', () => {
  it('过滤非 ACTIVE/过期账号', () => {
    const list = [acc({ sharedAcrossStores: true }), acc({ id: 'a2', status: 'EXPIRED' }), acc({ id: 'a3', isExpired: true })];
    expect(usableAccountsForStore(list, 's1').map((a) => a.id)).toEqual(['a1']);
  });
  it('商店级账号必须匹配商店；租户级账号必须开启共享', () => {
    const list = [
      acc({ id: 'store-match', storeId: 's1' }),
      acc({ id: 'store-other', storeId: 's2' }),
      acc({ id: 'tenant-shared', sharedAcrossStores: true }),
      acc({ id: 'tenant-private' }),
    ];
    expect(usableAccountsForStore(list, 's1').map((a) => a.id)).toEqual(['store-match', 'tenant-shared']);
  });
});
describe('defaultAccountCandidates', () => {
  it('仅租户级 ACTIVE 未过期账号可作默认', () => {
    const list = [acc(), acc({ id: 'a2', storeId: 's1' }), acc({ id: 'a3', status: 'REVOKED' })];
    expect(defaultAccountCandidates(list).map((a) => a.id)).toEqual(['a1']);
  });
});
describe('bindingHealth', () => {
  it('撤销/过期/不可用均失败关闭', () => {
    expect(bindingHealth(binding({ account: acc({ status: 'REVOKED' }) })).blocked).toBe(true);
    expect(bindingHealth(binding({ account: acc({ status: 'EXPIRED' }) })).blocked).toBe(true);
    expect(bindingHealth(binding({ account: acc({ isExpired: true }) })).blocked).toBe(true);
    expect(bindingHealth(binding({ account: acc({ usable: false }) })).blocked).toBe(true);
    expect(bindingHealth(binding()).blocked).toBe(false);
  });
});
describe('表单与文案', () => {
  it('三必填项齐全才可提交', () => {
    expect(isBindingFormComplete({ storeId: 's', supplierId: 'p', integrationAccountId: 'a' })).toBe(true);
    expect(isBindingFormComplete({ storeId: '', supplierId: 'p', integrationAccountId: 'a' })).toBe(false);
  });
  it('共享开关影响说明区分开启/关闭', () => {
    expect(sharedScopeImpactText(true)).toContain('候选账号');
    expect(sharedScopeImpactText(false)).toContain('阻断');
  });
  it('账号选项标签区分商店级/租户级共享/未共享', () => {
    expect(accountOptionLabel(acc({ storeId: 's1' }))).toContain('商店级');
    expect(accountOptionLabel(acc({ sharedAcrossStores: true }))).toContain('可共享');
    expect(accountOptionLabel(acc())).toContain('未共享');
  });
  it('截断分组与提示文案', () => {
    expect(truncatedGroups({ storesTruncated: true, suppliersTruncated: false, accountsTruncated: true } as any)).toEqual(['商店', '1688 账号']);
    expect(truncationText('商店级绑定', 200)).toContain('200');
  });
  it('删除确认文案强调失败关闭不回退', () => {
    const text = deleteBindingConfirmText(binding());
    expect(text).toContain('供应商A');
    expect(text).toContain('失败关闭');
  });
});

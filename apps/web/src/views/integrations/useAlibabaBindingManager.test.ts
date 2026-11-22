// SupplyBridge (c) 2026 www.djkz.top | 开发者: 微信 XTZDDJ / QQ 248197309 / admin@djkz.top
// REBUILT (Route B): covers useAlibabaBindingManager.ts restored from acceptance-image chunk.
import { describe, expect, it, vi } from 'vitest';
import { useAlibabaBindingManager } from './useAlibabaBindingManager';

function makeDeps(over: any = {}) {
  const options = {
    stores: [{ id: 's1', name: '商店A', status: 'ACTIVE' }],
    suppliers: [{ id: 'p1', name: '供应商A', code: 'SUP', status: 'ACTIVE', defaultAccountId: null }],
    accounts: [
      { id: 'a1', status: 'ACTIVE', isExpired: false, storeId: null, sharedAcrossStores: true, maskedLabel: 't****1', expiresAt: null, updatedAt: '' },
      { id: 'a2', status: 'ACTIVE', isExpired: false, storeId: 's1', sharedAcrossStores: false, maskedLabel: 's****2', expiresAt: null, updatedAt: '' },
    ],
    storesTruncated: false, suppliersTruncated: false, accountsTruncated: false, limit: 200,
  };
  const api = {
    getBindingOptions: vi.fn(async () => ({ data: options })),
    listAllStoreBindings: vi.fn(async () => ({ data: { items: [], truncated: false, limit: 200 } })),
    upsertStoreBinding: vi.fn(async () => ({})),
    deleteStoreBinding: vi.fn(async () => ({})),
    updateSharedScope: vi.fn(async () => ({})),
    setSupplierDefaultAccount: vi.fn(async () => ({})),
  };
  return {
    api,
    getRole: () => 'MERCHANT_ADMIN',
    notify: { success: vi.fn(), error: vi.fn() },
    confirm: vi.fn(async () => undefined),
    ...over,
  };
}

describe('权限门禁', () => {
  it('非 MERCHANT_ADMIN 不打开对话框/不提交', async () => {
    const deps = makeDeps({ getRole: () => 'MERCHANT_USER' });
    const m = useAlibabaBindingManager(deps);
    m.openCreateDialog();
    expect(m.dialogVisible.value).toBe(false);
    m.form.value = { storeId: 's1', supplierId: 'p1', integrationAccountId: 'a1' };
    await m.submitBinding();
    expect(deps.api.upsertStoreBinding).not.toHaveBeenCalled();
  });
});
describe('加载与去重', () => {
  it('并发 load 只触发一次请求', async () => {
    const deps = makeDeps();
    const m = useAlibabaBindingManager(deps);
    await Promise.all([m.load(), m.load()]);
    expect(deps.api.getBindingOptions).toHaveBeenCalledTimes(1);
    expect(m.options.value?.accounts).toHaveLength(2);
  });
  it('加载失败展示错误信息', async () => {
    const deps = makeDeps();
    deps.api.getBindingOptions = vi.fn(async () => { throw new Error('boom'); });
    const m = useAlibabaBindingManager(deps);
    await m.load();
    expect(m.loadError.value).toBe('boom');
  });
});
describe('商店级候选与表单', () => {
  it('选择商店后仅列出该商店可用账号', async () => {
    const deps = makeDeps();
    const m = useAlibabaBindingManager(deps);
    await m.load();
    m.form.value.storeId = 's1';
    expect(m.storeAccountChoices.value.map((a: any) => a.id)).toEqual(['a1', 'a2']);
    m.onStoreChange();
    expect(m.form.value.integrationAccountId).toBe('');
  });
  it('必填不全提交被拒绝并提示', async () => {
    const deps = makeDeps();
    const m = useAlibabaBindingManager(deps);
    await m.submitBinding();
    expect(m.formError.value).toContain('必填');
  });
  it('创建成功后关闭对话框并刷新', async () => {
    const deps = makeDeps();
    const m = useAlibabaBindingManager(deps);
    m.openCreateDialog();
    m.form.value = { storeId: 's1', supplierId: 'p1', integrationAccountId: 'a2' };
    await m.submitBinding();
    expect(deps.api.upsertStoreBinding).toHaveBeenCalledWith('p1', { storeId: 's1', integrationAccountId: 'a2' });
    expect(m.dialogVisible.value).toBe(false);
    expect(deps.notify.success).toHaveBeenCalled();
  });
});
describe('共享开关乐观回滚', () => {
  it('后端拒绝时回滚本地开关并报错', async () => {
    const deps = makeDeps();
    deps.api.updateSharedScope = vi.fn(async () => { throw new Error('denied'); });
    const m = useAlibabaBindingManager(deps);
    await m.load();
    const account: any = m.sharedAccounts.value[0];
    await m.onToggleShared(account, false);
    expect(account.sharedAcrossStores).toBe(true);
    expect(deps.notify.error).toHaveBeenCalledWith('denied');
  });
});
describe('删除绑定', () => {
  it('用户取消确认则不调用删除', async () => {
    const deps = makeDeps({ confirm: vi.fn(async () => { throw 'cancel'; }) });
    const m = useAlibabaBindingManager(deps);
    await m.removeBinding({ id: 'b1', storeId: 's1', supplierId: 'p1' } as any);
    expect(deps.api.deleteStoreBinding).not.toHaveBeenCalled();
  });
});

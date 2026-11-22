// SupplyBridge (c) 2026 www.djkz.top | 开发者: 微信 XTZDDJ / QQ 248197309 / admin@djkz.top
// REBUILT (Route B) from acceptance-image web chunk ConnectionStatus-W65mry6M.js (phase-83 build).
// 绑定管理 composable：权限门禁、失败关闭提示、截断告警、乐观开关回滚均按编译产物逐句还原。
import { computed, ref } from 'vue';
import type { BindingOptions, StoreBinding } from '../../api/integrations';
import {
  accountOptionLabel,
  bindingHealth,
  bindingSourceLabel,
  canManageBindings,
  defaultAccountCandidates,
  deleteBindingConfirmText,
  isBindingFormComplete,
  sharedScopeImpactText,
  truncatedGroups,
  truncationText,
  usableAccountsForStore,
  type BindingAccount,
} from './alibaba-binding.display';

export interface BindingManagerDeps {
  api: {
    getBindingOptions: () => Promise<{ data: BindingOptions }>;
    listAllStoreBindings: () => Promise<{ data: { items: StoreBinding[]; truncated: boolean; limit: number } }>;
    upsertStoreBinding: (supplierId: string, payload: { storeId: string; integrationAccountId: string }) => Promise<unknown>;
    deleteStoreBinding: (supplierId: string, storeId: string) => Promise<unknown>;
    updateSharedScope: (id: string, shared: boolean) => Promise<unknown>;
    setSupplierDefaultAccount: (supplierId: string, accountId: string | null) => Promise<unknown>;
  };
  getRole: () => string | undefined | null;
  notify: { success: (msg: string) => void; error: (msg: string) => void };
  confirm: (message: string, title: string) => Promise<void>;
}

export function useAlibabaBindingManager(deps: BindingManagerDeps) {
  const canManage = computed(() => canManageBindings(deps.getRole()));
  const loading = ref(false);
  const loadError = ref('');
  const options = ref<BindingOptions | null>(null);
  const bindings = ref<StoreBinding[]>([]);
  const busy = ref(false);
  const switchingAccountId = ref<string | null>(null);
  const bindingsTruncated = ref(false);
  const bindingLimit = ref(0);
  const dialogVisible = ref(false);
  const dialogMode = ref<'create' | 'edit'>('create');
  const editingBindingId = ref<string | null>(null);
  const form = ref({ storeId: '', supplierId: '', integrationAccountId: '' });
  const formError = ref('');

  const tenantAccounts = computed<BindingAccount[]>(() => (options.value?.accounts ?? []) as BindingAccount[]);
  const sharedAccounts = computed(() => tenantAccounts.value.filter((a) => !a.storeId));
  const defaultCandidates = computed(() => defaultAccountCandidates(tenantAccounts.value));
  const storeAccountChoices = computed(() =>
    form.value.storeId ? usableAccountsForStore(tenantAccounts.value, form.value.storeId) : [],
  );
  const formSubmittable = computed(() => isBindingFormComplete(form.value) && !busy.value);
  const truncatedGroupsList = computed(() => (options.value ? truncatedGroups(options.value) : []));
  const optionLimit = computed(() => options.value?.limit ?? bindingLimit.value ?? 0);
  const bindingTruncationText = computed(() => truncationText('商店级绑定', bindingLimit.value || optionLimit.value));

  function accountLabel(account: BindingAccount): string {
    return accountOptionLabel(account);
  }

  let inflight: Promise<void> | null = null;
  function load(): Promise<void> {
    if (!inflight) {
      inflight = (async () => {
        loading.value = true;
        loadError.value = '';
        try {
          const [opt, list] = await Promise.all([deps.api.getBindingOptions(), deps.api.listAllStoreBindings()]);
          options.value = opt.data;
          bindings.value = list.data.items;
          bindingsTruncated.value = list.data.truncated;
          bindingLimit.value = list.data.limit;
        } catch (err) {
          loadError.value = err instanceof Error ? err.message : '绑定管理数据加载失败';
        } finally {
          loading.value = false;
          inflight = null;
        }
      })();
    }
    return inflight;
  }

  function openCreateDialog(): void {
    if (!canManage.value) return;
    dialogMode.value = 'create';
    editingBindingId.value = null;
    form.value = { storeId: '', supplierId: '', integrationAccountId: '' };
    formError.value = '';
    dialogVisible.value = true;
  }
  function openEditDialog(binding: StoreBinding): void {
    if (!canManage.value) return;
    dialogMode.value = 'edit';
    editingBindingId.value = binding.id;
    form.value = {
      storeId: binding.storeId,
      supplierId: binding.supplierId,
      integrationAccountId: binding.integrationAccountId,
    };
    formError.value = '';
    dialogVisible.value = true;
  }
  function onStoreChange(): void {
    form.value.integrationAccountId = '';
    formError.value = '';
  }
  async function submitBinding(): Promise<void> {
    if (!canManage.value) return;
    if (!isBindingFormComplete(form.value)) {
      formError.value = '商店、供应商和 1688 账号均为必填项';
      return;
    }
    if (busy.value) return;
    busy.value = true;
    formError.value = '';
    try {
      await deps.api.upsertStoreBinding(form.value.supplierId, {
        storeId: form.value.storeId,
        integrationAccountId: form.value.integrationAccountId,
      });
      deps.notify.success(dialogMode.value === 'create' ? '商店级账号绑定已创建' : '商店级账号绑定已更新');
      dialogVisible.value = false;
      await load();
    } catch (err) {
      formError.value = err instanceof Error ? err.message : '绑定保存失败，后端已拒绝该操作';
    } finally {
      busy.value = false;
    }
  }
  async function removeBinding(binding: StoreBinding): Promise<void> {
    if (!canManage.value) return;
    try {
      await deps.confirm(deleteBindingConfirmText(binding), '删除商店级绑定');
    } catch {
      return;
    }
    if (busy.value) return;
    busy.value = true;
    try {
      await deps.api.deleteStoreBinding(binding.supplierId, binding.storeId);
      deps.notify.success('绑定已删除，后续路由按供应商默认账号规则处理');
      await load();
    } catch (err) {
      deps.notify.error(err instanceof Error ? err.message : '绑定删除失败');
    } finally {
      busy.value = false;
    }
  }
  async function onToggleShared(account: BindingAccount, shared: boolean): Promise<void> {
    if (!canManage.value) return;
    switchingAccountId.value = account.id;
    const previous = account.sharedAcrossStores;
    account.sharedAcrossStores = shared;
    try {
      await deps.api.updateSharedScope(account.id, shared);
      deps.notify.success(shared ? '已开启跨商店共享' : '已关闭跨商店共享');
      await load();
    } catch (err) {
      account.sharedAcrossStores = previous;
      deps.notify.error(err instanceof Error ? err.message : '共享开关更新失败');
    } finally {
      switchingAccountId.value = null;
    }
  }
  async function onChangeDefaultAccount(supplierId: string, accountId: string | null): Promise<void> {
    if (!canManage.value || busy.value) return;
    busy.value = true;
    try {
      await deps.api.setSupplierDefaultAccount(supplierId, accountId);
      deps.notify.success(accountId ? '供应商默认账号已更新' : '已清除供应商默认账号');
      await load();
    } catch (err) {
      deps.notify.error(err instanceof Error ? err.message : '供应商默认账号设置失败');
      await load();
    } finally {
      busy.value = false;
    }
  }

  return {
    loading, loadError, options, bindings, busy, switchingAccountId, bindingsTruncated, bindingLimit,
    dialogVisible, dialogMode, editingBindingId, form, formError, canManage,
    tenantAccounts, sharedAccounts, defaultCandidates, storeAccountChoices, formSubmittable,
    truncatedGroups: truncatedGroupsList, optionLimit, bindingTruncationText,
    accountLabel, bindingHealth, bindingSourceLabel, sharedScopeImpactText,
    load, openCreateDialog, openEditDialog, onStoreChange, submitBinding, removeBinding, onToggleShared, onChangeDefaultAccount,
  };
}

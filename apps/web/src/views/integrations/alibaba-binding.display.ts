// SupplyBridge (c) 2026 www.djkz.top | 开发者: 微信 XTZDDJ / QQ 248197309 / admin@djkz.top
// REBUILT (Route B) from acceptance-image web chunk ConnectionStatus-W65mry6M.js (phase-83 build).
import type { BindingOptions, IntegrationAccount, StoreBinding } from '../../api/integrations';

export type BindingAccount = IntegrationAccount & { maskedLabel: string; usable?: boolean };

export function canManageBindings(role: string | undefined | null): boolean {
  return role === 'MERCHANT_ADMIN' || role === 'PLATFORM_ADMIN';
}
/** 商店级绑定候选：仅 ACTIVE 且未过期；商店级账号必须匹配商店，租户级账号必须开启共享。 */
export function usableAccountsForStore(accounts: BindingAccount[], storeId: string): BindingAccount[] {
  return accounts.filter((a) => {
    if (a.status !== 'ACTIVE' || a.isExpired) return false;
    if (a.storeId) return a.storeId === storeId;
    return a.sharedAcrossStores === true;
  });
}
/** 供应商默认账号候选：仅租户级（storeId 为 null）且 ACTIVE 未过期。 */
export function defaultAccountCandidates(accounts: BindingAccount[]): BindingAccount[] {
  return accounts.filter((a) => a.storeId === null && a.status === 'ACTIVE' && !a.isExpired);
}
export function bindingHealth(binding: StoreBinding): { type: string; label: string; blocked: boolean } {
  const a = binding.account;
  if (a.status === 'REVOKED') return { type: 'danger', label: '账号已解除授权 · 失败关闭中', blocked: true };
  if (a.status === 'EXPIRED' || a.isExpired) return { type: 'warning', label: '账号已过期 · 失败关闭中', blocked: true };
  if (a.usable) return { type: 'success', label: '账号可用', blocked: false };
  return { type: 'info', label: '账号状态待确认 · 失败关闭中', blocked: true };
}
export function bindingSourceLabel(): string {
  return '商店级显式绑定';
}
export function isBindingFormComplete(form: { storeId: string; supplierId: string; integrationAccountId: string }): boolean {
  return !!(form.storeId && form.supplierId && form.integrationAccountId);
}
export function sharedScopeImpactText(shared: boolean): string {
  return shared
    ? '开启后，该租户级账号可在无商店级绑定时作为各商店的候选账号；具体是否使用仍受供应商默认账号与歧义门禁约束。'
    : '关闭后，该账号不再允许跨商店使用，依赖它的供应商默认账号路由将被阻断；已存在的商店级显式绑定不受影响。';
}
export function accountOptionLabel(account: BindingAccount): string {
  if (account.storeId) return `${account.maskedLabel}（商店级）`;
  return account.sharedAcrossStores ? `${account.maskedLabel}（租户级·可共享）` : `${account.maskedLabel}（租户级·未共享）`;
}
export function truncatedGroups(options: BindingOptions): string[] {
  const groups: string[] = [];
  if (options.storesTruncated) groups.push('商店');
  if (options.suppliersTruncated) groups.push('供应商');
  if (options.accountsTruncated) groups.push('1688 账号');
  return groups;
}
export function truncationText(subject: string, limit: number): string {
  return `${subject}数据超过 ${limit} 条，当前仅显示前 ${limit} 条，列表可能不完整；请缩小数据范围后再操作。`;
}
export function deleteBindingConfirmText(binding: StoreBinding): string {
  return `确认删除「${binding.supplier.name}」在商店「${binding.store.name}」的专用 1688 账号绑定？\n删除后该商店将按路由规则回退到供应商默认账号；若无默认账号则失败关闭。\n注意：删除绑定不等于账号失效——账号被撤销或过期时绑定仍保留并直接阻断，不会自动切换。`;
}

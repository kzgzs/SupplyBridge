// SupplyBridge (c) 2026 www.djkz.top | 开发者: 微信 XTZDDJ / QQ 248197309 / admin@djkz.top
// REBUILT (Route B) from acceptance-image web chunk ConnectionStatus-W65mry6M.js (phase-83 build).
import type { GateStatus, GateStoreRow, IntegrationAccount } from '../../api/integrations';

const GATE_STATE_LABEL: Record<string, string> = {
  MOCK: 'MOCK 本地执行',
  LIVE_DISABLED: '真实采购禁用中',
  LIVE_READY: '1688 官方通道已验证',
  NOT_CONFIGURED: '桥接未配置完整',
  CREDENTIAL_UNVERIFIED: '1688 凭据已配置，待连接验证',
  CREDENTIAL_INVALID: '1688 凭据无效',
  TAMPERED_MODE_FAIL_CLOSED: '模式被篡改，已失败关闭',
};
const GATE_STATE_TAG: Record<string, string> = {
  MOCK: 'success',
  LIVE_DISABLED: 'warning',
  LIVE_READY: 'success',
  NOT_CONFIGURED: 'danger',
  CREDENTIAL_UNVERIFIED: 'warning',
  CREDENTIAL_INVALID: 'danger',
  TAMPERED_MODE_FAIL_CLOSED: 'danger',
};
const ACCOUNT_STATUS_LABEL: Record<string, string> = {
  ACTIVE: '有效',
  EXPIRED: '已过期',
  REVOKED: '已解除授权',
};

export function gateStateLabel(state: string): string {
  return GATE_STATE_LABEL[state] ?? state;
}
export function gateStateTagType(state: string): string {
  return GATE_STATE_TAG[state] ?? 'info';
}
export function accountStatusLabel(status: string): string {
  return ACCOUNT_STATUS_LABEL[status] ?? status;
}
/** 密文字段绝不允许出现在前端响应中；一旦出现即阻断展示并告警。 */
export function hasEncryptedCredentials(account: IntegrationAccount): boolean {
  return 'encryptedCredentials' in account;
}
export function liveProcurementLabel(enabled: boolean): string {
  return enabled ? '已启用' : '未启用';
}
export function isTenantAggregate(gate: GateStatus): boolean {
  return gate.scope === 'TENANT_AGGREGATE';
}
/** 逐店展示门禁，不静默取第一家商店。 */
export function gateRowsFor(gate: GateStatus): GateStoreRow[] {
  return isTenantAggregate(gate) ? gate.stores : [gate as unknown as GateStoreRow];
}
export function accountScopeLabel(account: IntegrationAccount): string {
  if (account.storeId) return `商店级（仅绑定商店 ${account.storeId.slice(0, 8)}…）`;
  return account.sharedAcrossStores ? '租户级（已允许跨商店共享）' : '租户级（未开启跨商店共享）';
}

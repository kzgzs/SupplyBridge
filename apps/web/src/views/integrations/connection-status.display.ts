// SupplyBridge (c) 2026 www.djkz.top | 开发者: 微信 XTZDDJ / QQ 248197309 / admin@djkz.top
// 连接状态页展示辅助：账号脱敏与状态文案。1688 通道唯一在平台侧，插件不接 1688。
import type { IntegrationAccount } from '../../api/integrations';

const ACCOUNT_STATUS_LABEL: Record<string, string> = {
  ACTIVE: '有效',
  EXPIRED: '已过期',
  REVOKED: '已解除授权',
};

export function accountStatusLabel(status: string): string {
  return ACCOUNT_STATUS_LABEL[status] ?? status;
}
/** 密文字段绝不允许出现在前端响应中；一旦出现即阻断展示并告警。 */
export function hasEncryptedCredentials(account: IntegrationAccount): boolean {
  return 'encryptedCredentials' in account;
}
export function accountScopeLabel(account: IntegrationAccount): string {
  if (account.storeId) return `商店级（仅绑定商店 ${account.storeId.slice(0, 8)}…）`;
  return account.sharedAcrossStores ? '租户级（已允许跨商店共享）' : '租户级（未开启跨商店共享）';
}
// SupplyBridge (c) 2026 www.djkz.top | 开发者: 微信 XTZDDJ / QQ 248197309 / admin@djkz.top
// REBUILT (Route B) from acceptance-image web chunk Issues-Tgaw24hn.js (phase-83 build).
// 核实证据展示纯函数：details 优先、回退字段、枚举白名单校验，按编译产物逐句还原。

export interface VerificationLike {
  details?: unknown;
  method?: string | null;
  result?: string | null;
  supplierOrderNumber?: string | null;
  summary?: string | null;
  checkedAt?: string | null;
}

export function isRecord(value: unknown): value is Record<string, any> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
export function detailsOf(verification: VerificationLike | null | undefined): Record<string, any> | null {
  return isRecord(verification?.details) ? (verification!.details as Record<string, any>) : null;
}
export function recheckResultOf(verification: VerificationLike | null | undefined): string | null {
  const d = detailsOf(verification);
  const value = d?.recheckResult ?? d?.comparison?.result;
  return typeof value === 'string' && isComparisonResult(value) ? value : null;
}
export function externalStatusOf(verification: VerificationLike | null | undefined): string | null {
  const d = detailsOf(verification);
  const value = d?.externalStatus ?? d?.comparison?.externalStatus;
  return typeof value === 'string' && isExternalStatus(value) ? value : null;
}
export function localStatusOf(verification: VerificationLike | null | undefined, fallback?: string | null): string | null {
  const value = detailsOf(verification)?.comparison?.localStatus;
  if (typeof value === 'string' && value) return value;
  return typeof fallback === 'string' && fallback ? fallback : null;
}
export function verificationSourceOf(verification: VerificationLike | null | undefined): string | null {
  const value = detailsOf(verification)?.source ?? verification?.method ?? null;
  return typeof value === 'string' && value ? value : null;
}
export function normalizedStageOf(verification: VerificationLike | null | undefined): string | null {
  const value = detailsOf(verification)?.normalizedStage;
  return typeof value === 'string' && value ? value : null;
}
export function supplierOrderNumberOf(verification: VerificationLike | null | undefined): string | null {
  const value = detailsOf(verification)?.supplierOrderNumber ?? verification?.supplierOrderNumber;
  return typeof value === 'string' && value ? value : null;
}
export function mismatchReasonOf(verification: VerificationLike | null | undefined): string | null {
  const value = detailsOf(verification)?.mismatch?.reason;
  return typeof value === 'string' && value ? value : null;
}
export function comparisonResultLabel(result: string | null | undefined): string {
  switch (result) {
    case 'MATCH': return '状态一致';
    case 'MISMATCH': return '状态不一致';
    case 'UNREADABLE': return '外部状态无法读取';
    case 'QUERY_FAILED': return '查询失败';
    case 'UNSUPPORTED': return '供应商接口不支持';
    default: return '未提供';
  }
}
export function externalStatusLabel(verification: VerificationLike | null | undefined): string {
  const external = externalStatusOf(verification);
  if (external) {
    switch (external) {
      case 'RECEIVED': return '供应商已收到采购请求';
      case 'ACCEPTED': return '供应商已接单';
      case 'SHIPPED': return '供应商已发货';
      case 'REJECTED': return '供应商已拒单';
      case 'CANCELLED': return '供应商已取消';
    }
  }
  switch (verification?.result) {
    case 'RECEIVED': return '供应商已收到采购请求';
    case 'ACCEPTED': return '供应商已接单';
    case 'REJECTED': return '供应商已拒单';
    case 'CANCELLED': return '供应商已取消';
    default: return '未提供';
  }
}
export function normalizedStageLabel(stage: string | null | undefined): string {
  switch (stage) {
    case 'ORDER_RECEIVED': return '供应商收到采购请求';
    case 'ORDER_ACCEPTED': return '供应商已接单';
    case 'ORDER_SHIPPED': return '供应商已发货';
    case 'ORDER_REJECTED': return '供应商已拒单';
    case 'ORDER_CANCELLED': return '供应商已取消';
    default: return '未提供';
  }
}
export function verificationSourceLabel(source: string | null | undefined): string {
  switch (source) {
    case 'FORCE_RECHECK': return '强制核实';
    case 'AUTO_QUERY': return '自动查询';
    case 'MANUAL': return '人工登记';
    default: return '未提供';
  }
}
export function isComparisonResult(value: string): boolean {
  return ['MATCH', 'MISMATCH', 'UNREADABLE', 'QUERY_FAILED', 'UNSUPPORTED'].includes(value);
}
export function isExternalStatus(value: string): boolean {
  return ['RECEIVED', 'ACCEPTED', 'SHIPPED', 'REJECTED', 'CANCELLED'].includes(value);
}

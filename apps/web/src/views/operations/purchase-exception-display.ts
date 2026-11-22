// SupplyBridge (c) 2026 www.djkz.top | 开发者: 微信 XTZDDJ / QQ 248197309 / admin@djkz.top
export function formatExceptionStatus(value: unknown): string {
  return typeof value === 'string' ? value : 'UNKNOWN';
}

export function canManualReview(role: unknown): boolean {
  return role === 'PLATFORM_ADMIN';
}

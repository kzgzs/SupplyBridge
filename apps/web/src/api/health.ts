// SupplyBridge (c) 2026 www.djkz.top | 开发者: 微信 XTZDDJ / QQ 248197309 / admin@djkz.top
import { API_PREFIX, type HealthStatus } from '@supplybridge/shared';

export async function fetchHealth(): Promise<HealthStatus> {
  const res = await fetch(`${API_PREFIX}/health`);
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return (await res.json()) as HealthStatus;
}

// SupplyBridge (c) 2026 www.djkz.top | 开发者: 微信 XTZDDJ / QQ 248197309 / admin@djkz.top
export const API_PREFIX = '/api/v1';

export enum OrderStatus {
  PENDING = 'pending',
  DISPATCHED = 'dispatched',
  PARTIALLY_SHIPPED = 'partially_shipped',
  SHIPPED = 'shipped',
  COMPLETED = 'completed',
  CANCELLED = 'cancelled',
}

export enum PurchaseOrderStatus {
  PENDING = 'pending',
  ACCEPTED = 'accepted',
  REJECTED = 'rejected',
  SHIPPED = 'shipped',
  CANCELLED = 'cancelled',
}

export enum Platform {
  WOOCOMMERCE = 'woocommerce',
  SHOPIFY = 'shopify',
  TIKTOK = 'tiktok',
  TAOBAO = 'taobao',
  PDD = 'pdd',
}

export interface HealthCheckResult {
  status: 'ok' | 'degraded' | 'down';
  latencyMs?: number;
  error?: string;
}

export interface HealthStatus {
  status: 'ok' | 'degraded' | 'down';
  service: string;
  timestamp: string;
  uptime: number;
  checks?: Record<string, HealthCheckResult>;
}

// SupplyBridge (c) 2026 www.djkz.top | 开发者: 微信 XTZDDJ / QQ 248197309 / admin@djkz.top
import { http } from './http';

export interface StoreConnection {
  saas_url: string;
  tenant_id: string;
  store_id: string;
  api_key: string;
  webhook_secret: string;
}

export interface StoreRow {
  id: string;
  name: string;
  platform: string;
  externalId: string;
  status: string;
  hasApiKey: boolean;
  hasWebhookSecret: boolean;
  apiKeyRotatedAt: string | null;
  siteUrl: string;
  createdAt: string;
}

export const storesApi = {
  list: () => http.get<StoreRow[]>('/stores').then((r) => r.data),
  create: (dto: { name: string; platform?: string }) =>
    http.post<StoreRow & { connection: StoreConnection }>('/stores', dto).then((r) => r.data),
  credentials: (id: string) =>
    http.get<{ id: string; name: string; connection: StoreConnection }>(`/stores/${id}/credentials`).then((r) => r.data),
  rename: (id: string, name: string) => http.patch(`/stores/${id}`, { name }).then((r) => r.data),
  setStatus: (id: string, status: 'ACTIVE' | 'DISCONNECTED') => http.patch(`/stores/${id}/status`, { status }).then((r) => r.data),
};

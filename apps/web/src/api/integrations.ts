// SupplyBridge (c) 2026 www.djkz.top | 开发者: 微信 XTZDDJ / QQ 248197309 / admin@djkz.top
// REBUILT (Route B) from acceptance-image web chunk ConnectionStatus-W65mry6M.js (phase-83 build).
// Endpoints/payloads reproduced verbatim from the compiled client object.
import { http } from './http';

export interface GateStoreRow {
  storeId: string;
  storeName: string;
  state: string;
  bridgeConfigured: boolean;
  reasons: string[];
  checkedAt: string;
}
export interface GateStatus {
  scope: 'TENANT_AGGREGATE' | 'STORE';
  state: string;
  liveProcurementEnabled: boolean;
  stores: GateStoreRow[];
  storeId?: string;
  storeName?: string;
  bridgeConfigured?: boolean;
  reasons?: string[];
  checkedAt?: string;
}
export interface IntegrationAccount {
  id: string;
  status: 'ACTIVE' | 'EXPIRED' | 'REVOKED';
  isExpired: boolean;
  expiresAt: string | null;
  updatedAt: string;
  storeId: string | null;
  sharedAcrossStores: boolean;
  maskedLabel?: string;
  usable?: boolean;
}
export interface BindingOptions {
  stores: { id: string; name: string; status: string }[];
  suppliers: { id: string; name: string; code: string; status: string; defaultAccountId: string | null }[];
  accounts: (IntegrationAccount & { maskedLabel: string })[];
  storesTruncated: boolean;
  suppliersTruncated: boolean;
  accountsTruncated: boolean;
  limit: number;
}
export interface StoreBinding {
  id: string;
  storeId: string;
  supplierId: string;
  integrationAccountId: string;
  updatedAt: string;
  store: { id: string; name: string };
  supplier: { id: string; name: string };
  account: IntegrationAccount & { maskedLabel: string; usable: boolean };
}
export interface StoreBindingList {
  items: StoreBinding[];
  truncated: boolean;
  limit: number;
}

export const integrationsApi = {
  gateStatus: (storeId?: string) =>
    http.get<GateStatus>('/integrations/1688/bridge/gate', { params: storeId ? { storeId } : undefined }),
  listAccounts: () => http.get<IntegrationAccount[]>('/integrations/1688'),
  updateSharedScope: (id: string, sharedAcrossStores: boolean) =>
    http.patch(`/integrations/1688/${id}/shared-scope`, { sharedAcrossStores }),
  listStoreBindings: (supplierId: string) =>
    http.get<StoreBinding[]>(`/integrations/1688/suppliers/${supplierId}/store-bindings`),
  upsertStoreBinding: (supplierId: string, payload: { storeId: string; integrationAccountId: string }) =>
    http.put(`/integrations/1688/suppliers/${supplierId}/store-bindings`, payload),
  deleteStoreBinding: (supplierId: string, storeId: string) =>
    http.delete(`/integrations/1688/suppliers/${supplierId}/store-bindings/${storeId}`),
  setSupplierDefaultAccount: (supplierId: string, integrationAccountId: string | null) =>
    http.put(`/integrations/1688/suppliers/${supplierId}/default-account`, { integrationAccountId }),
  getBindingOptions: () => http.get<BindingOptions>('/integrations/1688/binding-options'),
  listAllStoreBindings: () => http.get<StoreBindingList>('/integrations/1688/store-bindings'),
  // 第五十一阶段：手动凭据 + 远程验证 + 真实采购开关
  createManualAccount: (payload: {
    label: string;
    appKey: string;
    appSecret: string;
    accessToken: string;
    refreshToken?: string;
    storeId?: string;
  }) => http.post<IntegrationAccount>('/integrations/1688/accounts/manual', payload),
  verifyAccount: (id: string, offerId: string) =>
    http.post<{ checkedAt: string; offerId: string; title: string }>(`/integrations/1688/${id}/verify`, { offerId }),
  setLiveProcurement: (supplierId: string, payload: { enabled: boolean; accountId: string; offerId?: string }) =>
    http.put(`/integrations/1688/suppliers/${supplierId}/live-procurement`, payload),
  getLiveProcurement: (supplierId: string) =>
    http.get<{ supplierId: string; liveProcurementEnabled: boolean; accountId: string | null; verifiedOfferId: string | null }>(
      `/integrations/1688/suppliers/${supplierId}/live-procurement`,
    ),
};

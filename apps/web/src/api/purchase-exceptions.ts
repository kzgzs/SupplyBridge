// SupplyBridge (c) 2026 www.djkz.top | 开发者: 微信 XTZDDJ / QQ 248197309 / admin@djkz.top
import { http } from './http';

export interface PurchaseExceptionQuery {
  status?: string;
  tenantId?: string;
  supplierId?: string;
  id?: string;
}

export const purchaseExceptionsApi = {
  list(params: PurchaseExceptionQuery = {}) {
    return http.get('/operations/purchase-exceptions', { params });
  },
  detail(id: string) {
    return http.get(`/operations/purchase-exceptions/${id}`);
  },
  review(id: string, data: { result: string; reason: string; note?: string; supplierOrderNumber?: string }) {
    return http.post(`/operations/purchase-exceptions/${id}/manual-review`, data);
  },
};

// SupplyBridge (c) 2026 www.djkz.top | 开发者: 微信 XTZDDJ / QQ 248197309 / admin@djkz.top
import { http } from './http';

// 第八十四至八十八阶段新增能力的前端 API 客户端。
export const growthApi = {
  // 计费
  plans: () => http.get('/billing/plans').then((r) => r.data),
  createPlan: (dto: unknown) => http.post('/billing/plans', dto).then((r) => r.data),
  updatePlan: (code: string, dto: unknown) => http.patch(`/billing/plans/${code}`, dto).then((r) => r.data),
  deletePlan: (code: string) => http.delete(`/billing/plans/${code}`).then((r) => r.data),
  subscription: () => http.get('/billing/subscription').then((r) => r.data),
  assignPlan: (dto: unknown) => http.post('/billing/subscription/assign', dto).then((r) => r.data),
  renew: (periodDays = 30) => http.post('/billing/subscription/renew', { periodDays }).then((r) => r.data),
  // 报表
  summary: (q: Record<string, string> = {}) => http.get('/reports/summary', { params: q }).then((r) => r.data),
  byStore: (q: Record<string, string> = {}) => http.get('/reports/by-store', { params: q }).then((r) => r.data),
  byProduct: (q: Record<string, string> = {}) => http.get('/reports/by-product', { params: q }).then((r) => r.data),
  timeseries: (q: Record<string, string> = {}) => http.get('/reports/timeseries', { params: q }).then((r) => r.data),
  exportCsv: (type: 'orders' | 'products') => http.get('/reports/export', { params: { type }, responseType: 'blob' }).then((r) => r.data),
  // 运费
  freightTemplates: () => http.get('/freight/templates').then((r) => r.data),
  createFreight: (dto: unknown) => http.post('/freight/templates', dto).then((r) => r.data),
  estimateFreight: (dto: unknown) => http.post('/freight/estimate', dto).then((r) => r.data),
  // 定价
  suggest: (dto: unknown) => http.post('/pricing/suggest', dto).then((r) => r.data),
  batchSuggest: (dto: unknown) => http.post('/pricing/batch', dto).then((r) => r.data),
  priceDrift: () => http.get('/pricing/drift').then((r) => r.data),
  // 通知
  channels: () => http.get('/notifications/channels').then((r) => r.data),
  createChannel: (dto: unknown) => http.post('/notifications/channels', dto).then((r) => r.data),
  notificationLogs: () => http.get('/notifications/logs').then((r) => r.data),
  dispatch: (event: string, payload: unknown = {}) => http.post('/notifications/dispatch', { event, payload }).then((r) => r.data),
  // 物流
  trackingEvents: (shipmentId: string) => http.get(`/logistics/shipments/${shipmentId}/events`).then((r) => r.data),
  refreshTracking: (shipmentId: string) => http.post(`/logistics/shipments/${shipmentId}/refresh`).then((r) => r.data),
  // 评分 / 风控
  scorecard: () => http.get('/insights/supplier-scorecard').then((r) => r.data),
  rotateKey: (storeId: string) => http.post(`/security/stores/${storeId}/rotate-key`).then((r) => r.data),
  auditTrail: () => http.get('/security/audit-trail').then((r) => r.data),
  // 支付
  paymentProviders: () => http.get('/payments/providers').then((r) => r.data),
  createCharge: (dto: unknown) => http.post('/payments/charge', dto).then((r) => r.data),
  purchasePlan: (dto: { planCode: string; provider: string; returnUrl?: string }) => http.post('/payments/purchase', dto).then((r) => r.data),
  sandboxConfirm: (outTradeNo: string) => http.post('/payments/sandbox-confirm', { outTradeNo }).then((r) => r.data),
  refund: (dto: unknown) => http.post('/payments/refund', dto).then((r) => r.data),
  transactions: () => http.get('/payments/transactions').then((r) => r.data),
  // 支付网关后台配置（超管）
  paymentAdminConfig: () => http.get('/payments/admin/config').then((r) => r.data),
  setPaymentConfig: (provider: string, dto: { enabled?: boolean; config?: Record<string, string> }) => http.put(`/payments/admin/config/${provider}`, dto).then((r) => r.data),
  setPaymentSandbox: (enabled: boolean | null) => http.post('/payments/admin/sandbox', { enabled }).then((r) => r.data),
  // 自定义供应链渠道
  customChannelConfig: () => http.get('/channels/custom/config').then((r) => r.data),
  saveCustomChannel: (dto: { name: string; baseUrl: string; token?: string; enabled?: boolean }) => http.put('/channels/custom/config', dto).then((r) => r.data),
  testCustomChannel: () => http.post('/channels/custom/test').then((r) => r.data),
  importCustomProducts: () => http.post('/channels/custom/import-products').then((r) => r.data),
  // 1688 ISV 第三方模式
  isvConfig: () => http.get('/isv/config').then((r) => r.data),
  setIsvConfig: (dto: unknown) => http.put('/isv/config', dto).then((r) => r.data),
  isvGuide: () => http.get('/isv/authorization-guide').then((r) => r.data),
};
// SupplyBridge (c) 2026 www.djkz.top | 开发者: 微信 XTZDDJ / QQ 248197309 / admin@djkz.top
export type AlibabaPurchaseCreateStatus = 'RECEIVED' | 'REJECTED';
export type AlibabaPurchaseVerificationStatus = 'FOUND' | 'NOT_FOUND' | 'UNKNOWN' | 'UNREADABLE';

export interface AlibabaPurchaseCreateRequest {
  outOrderId: string;
  mode: 'GENERAL' | 'FENXIAO';
  offerId: string;
  specId: string;
  skuId: string | null;
  quantity: number;
  address: Record<string, unknown>;
  previewId: string;
  currency: string;
  unitPrice: string;
  freightAmount: string;
  totalAmount: string;
}

export interface AlibabaPurchaseCreateResult {
  outOrderId: string;
  orderId: string;
  status: AlibabaPurchaseCreateStatus;
  paymentStatus: 'UNPAID';
  source: string;
  createdAt: string;
  raw: Record<string, unknown>;
}

export interface AlibabaPurchaseVerificationResult {
  outOrderId: string;
  status: AlibabaPurchaseVerificationStatus;
  orderId?: string;
  externalStatus?: 'RECEIVED' | 'ACCEPTED' | 'REJECTED' | 'CANCELLED' | 'SHIPPED';
  paymentStatus?: 'UNPAID' | 'PAID';
  message?: string;
  source: string;
  checkedAt: string;
  raw?: Record<string, unknown>;
}

export interface AlibabaProcurementClient {
  readonly source: string;
  createOrder(request: AlibabaPurchaseCreateRequest): Promise<AlibabaPurchaseCreateResult>;
  findOrderByOutOrderId(input: { outOrderId: string }): Promise<AlibabaPurchaseVerificationResult>;
}

// SupplyBridge (c) 2026 www.djkz.top | 开发者: 微信 XTZDDJ / QQ 248197309 / admin@djkz.top
import type {
  FenxiaoRelationship,
  RemoteInventory,
  RemoteOfferDetail,
  RemoteOfferSku,
  RemoteOrderPreviewRequest,
  RemoteOrderPreviewResult,
  RemotePurchaseMode,
  ShipmentRecord,
  SupplierOrderRecord,
} from '../../../connectors/connector-sdk';

export type AlibabaBridgeAction =
  | 'capabilities'
  | 'gateStatus'
  | 'testConnection'
  | 'getOfferDetail'
  | 'getOfferSkus'
  | 'queryInventory'
  | 'previewOrder'
  | 'createPurchaseOrder'
  | 'getPurchaseOrderStatus'
  | 'cancelPurchaseOrder'
  | 'fetchShipment';

export interface AlibabaBridgeRequest {
  action: AlibabaBridgeAction;
  tenantId?: string;
  storeId?: string;
  supplierId?: string;
  supplierProductId?: string;
  idempotencyKey?: string;
  offerId?: string;
  specId?: string | null;
  quantity?: number;
  /** createPurchaseOrder 必填：GENERAL/FENXIAO，插件端做白名单失败关闭。 */
  mode?: RemotePurchaseMode;
  /** 真实建单收货地址（来自订单 shippingAddress），插件端校验完整性。 */
  address?: Record<string, unknown> | null;
  /** FENXIAO 内部标准化代销关系凭证（含资格三态）。 */
  fenxiaoRelationship?: FenxiaoRelationship;
  preview?: RemoteOrderPreviewRequest;
  createItems?: Array<{ offerId: string; specId?: string | null; quantity: number }>;
}

export type AlibabaBridgePayload =
  | RemoteOfferDetail
  | RemoteOfferSku[]
  | RemoteInventory
  | RemoteOrderPreviewResult
  | SupplierOrderRecord
  | ShipmentRecord
  | AlibabaGateStatus
  | Record<string, unknown>;

export interface AlibabaBridgeResponse {
  ok: boolean;
  source: 'MOCK_1688_LOCAL' | 'ALIBABA_1688_LOCAL';
  result?: AlibabaBridgePayload;
  errorCode?: string;
  error?: string;
  retryable?: boolean;
  checkedAt: string;
}

/**
 * 双端统一门禁状态模型（只读）。
 * LIVE_READY = 插件侧 1688 凭据齐备且连接验证通过，真实采购可用。
 */
export type AlibabaGateState =
  | 'MOCK'
  | 'LIVE_DISABLED'
  | 'LIVE_READY'
  | 'NOT_CONFIGURED'
  | 'CREDENTIAL_UNVERIFIED'
  | 'CREDENTIAL_INVALID'
  | 'TAMPERED_MODE_FAIL_CLOSED';

export interface AlibabaGateStatus {
  state: AlibabaGateState;
  liveProcurementEnabled: boolean;
  bridgeConfigured: boolean;
  reasons: string[];
  checkedAt: string;
}

/**
 * 单商店门禁视图（显式传入 storeId 时返回）。
 */
export interface AlibabaStoreGateStatus extends AlibabaGateStatus {
  scope: 'STORE';
  storeId: string;
  storeName: string;
}

/**
 * 租户级门禁聚合视图（未指定 storeId 时返回）。
 * 逐商店枚举租户内全部 WooCommerce 商店，绝不 findFirst 静默取第一个商店；
 * 顶层 state 按“最保守优先级”收敛，各商店真实状态保留在 stores 中。
 */
export interface AlibabaTenantGateStatus {
  scope: 'TENANT_AGGREGATE';
  state: AlibabaGateState;
  liveProcurementEnabled: boolean;
  stores: AlibabaStoreGateStatus[];
  checkedAt: string;
}

/** 聚合收敛优先级：下标越小越保守，顶层 state 取所有商店中最保守者。 */
export const ALIBABA_GATE_STATE_PRIORITY: readonly AlibabaGateState[] = [
  'TAMPERED_MODE_FAIL_CLOSED',
  'CREDENTIAL_INVALID',
  'NOT_CONFIGURED',
  'CREDENTIAL_UNVERIFIED',
  'LIVE_DISABLED',
  'MOCK',
  'LIVE_READY',
];

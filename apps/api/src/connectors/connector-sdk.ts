// SupplyBridge (c) 2026 www.djkz.top | 开发者: 微信 XTZDDJ / QQ 248197309 / admin@djkz.top
/**
 * 统一连接器 SDK：能力描述、标准错误与操作结果。
 * 该文件不依赖 Nest 运行时，可被 mock connector、未来真实连接器和测试复用。
 */

export type CapabilityStatus =
  | 'supported'
  | 'unsupported'
  | 'requires_manual'
  | 'unverified'
  | 'temporarily_unavailable'
  | 'unknown';

export type ConnectorErrorCode =
  | 'TIMEOUT'
  | 'RATE_LIMITED'
  | 'UNAUTHORIZED'
  | 'UNSUPPORTED'
  | 'REQUIRES_MANUAL'
  | 'SYSTEM_ERROR'
  | 'INVALID_REQUEST'
  | 'NETWORK_ERROR'
  | 'UNKNOWN'
  | 'NOT_FOUND'
  | 'TEMPORARILY_NOT_FOUND'
  | 'CANCEL_REJECTED'
  | 'UNREADABLE'
  | 'IDEMPOTENCY_CONFLICT'
  | 'FENXIAO_RELATIONSHIP_MISSING'
  | 'FENXIAO_RELATIONSHIP_UNVERIFIED';

export interface CapabilityDescriptor {
  status: CapabilityStatus;
  reason?: string;
}

export interface ConnectorOperationSuccess<T> {
  status: 'supported';
  data: T;
}

export interface ConnectorOperationUnsupported {
  status: 'unsupported';
  code: 'UNSUPPORTED';
  error: string;
  retryable: false;
}

export interface ConnectorOperationManual {
  status: 'requires_manual';
  code: 'REQUIRES_MANUAL';
  error: string;
  retryable: false;
}

export interface ConnectorOperationFailure {
  status: 'failed';
  code: Exclude<ConnectorErrorCode, 'UNSUPPORTED' | 'REQUIRES_MANUAL'>;
  error: string;
  retryable: boolean;
}

export type ConnectorOperationResult<T> =
  | ConnectorOperationSuccess<T>
  | ConnectorOperationUnsupported
  | ConnectorOperationManual
  | ConnectorOperationFailure;

export interface ConnectorTestResult {
  checkedAt: string;
}

export interface CreateSupplierOrderInput {
  idempotencyKey: string;
  tenantId: string;
  purchaseOrderId: string;
  supplierId: string;
  currency: string;
  /**
   * 采购模式：GENERAL 普通批发 / FENXIAO 分销代销。
   * 1688 桥接链路要求显式提供，缺失时由连接器失败关闭，不做默认降级。
   */
  mode?: RemotePurchaseMode;
  /**
   * 预览阶段冻结的权威商店快照（第四十四阶段）。
   * 桥接建单时必须与采购单→订单所属商店一致，不一致即失败关闭，防止跨店通道串用。
   */
  routedStoreId?: string;
  items: Array<{
    supplierProductId: string;
    title: string;
    quantity: number;
    costPrice: string;
  }>;
  /**
   * FENXIAO 模式下的内部标准化代销关系凭证（非 1688 官方字段）。
   * OFFICIAL_API_MAPPING_PENDING：真实接入时需替换/映射为 1688 官方代销关系接口
   * 返回的关系标识与有效性字段，当前仅在 MOCK 链路内有效，不得当作官方凭证透传。
   */
  fenxiaoRelationship?: FenxiaoRelationship;
}

/**
 * 代销关系资格三态（第四十四阶段）：
 * - MOCK_TEST：仅来自 MOCK 测试客户端的模拟证据，只能在 MOCK 链路使用；
 * - UNVERIFIED：没有可验证的关系证据，真实/MOCK 采购都必须失败关闭；
 * - OFFICIAL_VERIFIED：经 1688 官方代销关系接口验证（当前无任何代码路径可产生该状态）。
 */
export type FenxiaoQualificationState = 'MOCK_TEST' | 'UNVERIFIED' | 'OFFICIAL_VERIFIED';

export interface FenxiaoRelationship {
  active: boolean;
  supplierId?: string;
  qualification: FenxiaoQualificationState;
  /** 证据来源标识，例如 MOCK_1688_ORDER_PREVIEW；官方验证后记录官方接口/凭据来源。 */
  evidenceSource?: string;
  verifiedAt?: string | null;
}

export interface PurchaseOrderExistenceRecord {
  exists: boolean;
  reason?: 'NOT_FOUND' | 'TEMPORARILY_NOT_FOUND';
  supplierOrderNumber?: string;
  status?: SupplierOrderRecord['status'];
  checkedAt: string;
}

export interface SupplierOrderRecord {
  supplierOrderNumber: string;
  status: 'RECEIVED' | 'ACCEPTED' | 'REJECTED' | 'CANCELLED' | 'SHIPPED';
  createdAt: string;
}

export interface ShipmentRecord {
  carrier: string;
  trackingNumber: string;
  status: 'PENDING' | 'SHIPPED' | 'IN_TRANSIT' | 'DELIVERED';
  shippedAt?: string;
  deliveredAt?: string;
}

export interface RemoteInventory {
  supplierProductId: string;
  quantity: number;
  observedAt: string;
}

export interface RemoteProduct {
  supplierProductId: string;
  title: string;
  costPrice: string;
  currency: string;
}

export interface RemoteProductPrice {
  supplierProductId: string;
  costPrice: string;
  currency: string;
  observedAt: string;
}
// 远端字段三态：KNOWN 包含真实 0，NOT_PROVIDED 表示对方明确未返回，UNKNOWN 表示适配层尚不能确认。
export type RemoteCatalogField<T> =
  | { state: "KNOWN"; value: T }
  | { state: "NOT_PROVIDED" }
  | { state: "UNKNOWN" };

export interface RemoteOfferSku {
  specId: string | null;
  skuId: string | null;
  attributes: Record<string, string | null>;
  imageUrl: string | null;
  wholesalePrice: RemoteCatalogField<string>;
  consignPrice: RemoteCatalogField<string>;
  quantityAvailable: RemoteCatalogField<number>;
}

export interface RemoteOfferDetail {
  offerId: string;
  openOfferId: string | null;
  title: string;
  imageUrl: string | null;
  status: string | null;
  attributes: Record<string, string | null>;
  minOrderQuantity: RemoteCatalogField<number>;
  currency: string;
  wholesalePrice: RemoteCatalogField<string>;
  consignPrice: RemoteCatalogField<string>;
  quantityAvailable: RemoteCatalogField<number>;
  skus: RemoteOfferSku[];
  observedAt: string;
  source: string;
}

export type RemotePurchaseMode = "GENERAL" | "FENXIAO";

export interface RemotePreviewAddress {
  receiverName: string;
  phone: string;
  countryCode?: string;
  provinceCode?: string;
  provinceName?: string;
  cityCode?: string;
  cityName?: string;
  districtCode?: string;
  districtName?: string;
  detailAddress: string;
  postcode?: string;
}

export interface RemoteOrderPreviewItem {
  offerId: string;
  specId: string | null;
  skuId: string | null;
  quantity: number;
}

export interface RemoteOrderPreviewRequest {
  tenantId: string;
  mode: RemotePurchaseMode;
  item: RemoteOrderPreviewItem;
  address: RemotePreviewAddress;
  saleUnitPrice?: string;
}

export type RemotePreviewErrorCode =
  | "OFFER_NOT_FOUND"
  | "SPEC_NOT_FOUND"
  | "UNSUPPORTED_MODE"
  | "INSUFFICIENT_STOCK"
  | "BELOW_MIN_ORDER"
  | "FENXIAO_RELATIONSHIP_MISSING"
  | "UNKNOWN_PRICE"
  | "UNKNOWN_FREIGHT"
  | "ADDRESS_INVALID"
  | "PROVIDER_REJECTED"
  | "UNKNOWN";

export interface RemoteOrderPreviewResult {
  success: boolean;
  mode: RemotePurchaseMode;
  item: RemoteOrderPreviewItem;
  currency: string;
  unitPrice?: string;
  itemsAmount?: string;
  freightAmount?: string;
  discountAmount?: string;
  totalAmount?: string;
  tradeTerms: string[];
  fulfillmentPolicy?: string;
  errorCode?: RemotePreviewErrorCode;
  errorMessage?: string;
  source: string;
  previewedAt: string;
  expiresAt: string;
  /** FENXIAO 预览返回的代销关系资格证据；GENERAL 不返回。 */
  fenxiaoRelationship?: FenxiaoRelationship;
}


export interface SupplierConnectorCapabilities {
  idempotentCreate?: boolean;
  authorize: CapabilityDescriptor;
  testConnection: CapabilityDescriptor;
  createPurchaseOrder: CapabilityDescriptor;
  getPurchaseOrderStatus: CapabilityDescriptor;
  purchaseOrderExists: CapabilityDescriptor;
  queryInventory: CapabilityDescriptor;
  cancelPurchaseOrder: CapabilityDescriptor;
  fetchShipment: CapabilityDescriptor;
}

export interface CatalogConnectorCapabilities {
  fetchProducts: CapabilityDescriptor;
  fetchInventory: CapabilityDescriptor;
  fetchPricing: CapabilityDescriptor;
  fetchOfferDetails?: CapabilityDescriptor;
}

export interface SupplierConnector {
  describeCapabilities(): SupplierConnectorCapabilities;
  testConnection(input: { tenantId: string; supplierId: string }): Promise<ConnectorOperationResult<ConnectorTestResult>>;
  createPurchaseOrder(input: CreateSupplierOrderInput): Promise<ConnectorOperationResult<SupplierOrderRecord>>;
  getPurchaseOrderStatus(idempotencyKey: string): Promise<ConnectorOperationResult<SupplierOrderRecord>>;
  purchaseOrderExists(idempotencyKey: string): Promise<ConnectorOperationResult<PurchaseOrderExistenceRecord>>;
  queryInventory(supplierProductId: string): Promise<ConnectorOperationResult<RemoteInventory>>;
  supportsCancel?(idempotencyKey: string): Promise<boolean>;
  cancelPurchaseOrder(input: { idempotencyKey: string; reason?: string }): Promise<ConnectorOperationResult<never>>;
  fetchShipment(input: { idempotencyKey: string }): Promise<ConnectorOperationResult<ShipmentRecord>>;
  previewOrder?(request: RemoteOrderPreviewRequest): Promise<ConnectorOperationResult<RemoteOrderPreviewResult>>;
}

export interface CatalogConnector {
  describeCapabilities(): CatalogConnectorCapabilities;
  getProduct(supplierProductId: string): Promise<ConnectorOperationResult<RemoteProduct>>;
  queryInventory(supplierProductId: string): Promise<ConnectorOperationResult<RemoteInventory>>;
  getProductPricing(supplierProductId: string): Promise<ConnectorOperationResult<RemoteProductPrice>>;
  getOfferDetail?(offerId: string): Promise<ConnectorOperationResult<RemoteOfferDetail>>;
  getOfferSkus?(offerId: string): Promise<ConnectorOperationResult<RemoteOfferSku[]>>;
}

export class ConnectorError extends Error {
  constructor(
    message: string,
    public readonly code: ConnectorErrorCode,
    public readonly retryable: boolean,
  ) {
    super(message);
    this.name = 'ConnectorError';
  }

  static timeout(message = '连接器请求超时'): ConnectorError {
    return new ConnectorError(message, 'TIMEOUT', true);
  }

  static rateLimited(message = '连接器触发限流'): ConnectorError {
    return new ConnectorError(message, 'RATE_LIMITED', true);
  }

  static unauthorized(message = '连接器授权过期或凭据无效'): ConnectorError {
    return new ConnectorError(message, 'UNAUTHORIZED', false);
  }

  static unsupported(message = '连接器不支持该能力'): ConnectorError {
    return new ConnectorError(message, 'UNSUPPORTED', false);
  }

  static requiresManual(message = '该能力需要人工处理'): ConnectorError {
    return new ConnectorError(message, 'REQUIRES_MANUAL', false);
  }

  static system(message = '连接器系统错误'): ConnectorError {
    return new ConnectorError(message, 'SYSTEM_ERROR', true);
  }

  static invalidRequest(message = '连接器请求参数错误'): ConnectorError {
    return new ConnectorError(message, 'INVALID_REQUEST', false);
  }

  static network(message = '连接器网络错误'): ConnectorError {
    return new ConnectorError(message, 'NETWORK_ERROR', true);
  }
}

export function isAmbiguousConnectorCode(code: ConnectorErrorCode): boolean {
  return code === 'TIMEOUT'
    || code === 'RATE_LIMITED'
    || code === 'NETWORK_ERROR'
    || code === 'SYSTEM_ERROR'
    || code === 'UNKNOWN'
    || code === 'TEMPORARILY_NOT_FOUND';
}

export function toConnectorError(error: unknown): ConnectorError {
  if (error instanceof ConnectorError) return error;
  if (error instanceof Error) {
    return new ConnectorError(error.message || '连接器未知错误', 'UNKNOWN', false);
  }
  return new ConnectorError('连接器未知错误', 'UNKNOWN', false);
}

export function toOperationResult<T>(error: ConnectorError): ConnectorOperationResult<T> {
  if (error.code === 'UNSUPPORTED') {
    return {
      status: 'unsupported',
      code: 'UNSUPPORTED',
      error: error.message,
      retryable: false,
    };
  }
  if (error.code === 'REQUIRES_MANUAL') {
    return {
      status: 'requires_manual',
      code: 'REQUIRES_MANUAL',
      error: error.message,
      retryable: false,
    };
  }
  return {
    status: 'failed',
    code: error.code,
    error: error.message,
    retryable: error.retryable,
  };
}

export async function executeConnectorOperation<T>(
  operation: () => Promise<T>,
): Promise<ConnectorOperationResult<T>> {
  try {
    return { status: 'supported', data: await operation() };
  } catch (error) {
    const normalized = toConnectorError(error);
    return toOperationResult<T>(normalized);
  }
}

// SupplyBridge (c) 2026 www.djkz.top | 开发者: 微信 XTZDDJ / QQ 248197309 / admin@djkz.top
import {
  ConnectorError,
  executeConnectorOperation,
  type CatalogConnector,
  type CatalogConnectorCapabilities,
  type ConnectorOperationResult,
  type ConnectorTestResult,
  type CreateSupplierOrderInput,
  type PurchaseOrderExistenceRecord,
  type RemoteInventory,
  type RemoteProduct,
  type RemoteProductPrice,
  type ShipmentRecord,
  type SupplierConnector,
  type SupplierConnectorCapabilities,
  type SupplierOrderRecord,
} from './connector-sdk';

/**
 * 自定义供应链渠道连接器（标准 REST 契约）。
 * 站长/第三方供应链网站按以下契约实现接口，租户即可在后台把商店与自建供应链连通：
 *   GET  {base}/api/v1/ping                          → { ok: true }
 *   GET  {base}/api/v1/products?page=&pageSize=      → { items: [{ productId, title, costPrice, currency, minOrderQty?, quantity? }], nextCursor? }
 *   GET  {base}/api/v1/products/{productId}          → 同上单个商品
 *   GET  {base}/api/v1/products/{productId}/inventory→ { quantity }
 *   POST {base}/api/v1/orders                        → { orderNumber, status, createdAt }（请求头 Idempotency-Key 幂等）
 *   GET  {base}/api/v1/orders/by-key/{key}           → 同上；404=订单不存在
 *   POST {base}/api/v1/orders/by-key/{key}/cancel    → { ok: true }
 *   GET  {base}/api/v1/orders/by-key/{key}/shipment  → { carrier, trackingNumber, status, shippedAt?, deliveredAt? }
 * 鉴权：Authorization: Bearer <token>。status 取值 RECEIVED/ACCEPTED/REJECTED/CANCELLED/SHIPPED。
 */
export interface CustomChannelConfig {
  baseUrl: string;
  token?: string;
  timeoutMs?: number;
}

const ORDER_STATUSES = new Set(['RECEIVED', 'ACCEPTED', 'REJECTED', 'CANCELLED', 'SHIPPED']);
const SHIPMENT_STATUSES = new Set(['PENDING', 'SHIPPED', 'IN_TRANSIT', 'DELIVERED']);

export class CustomSupplyChainConnector implements SupplierConnector, CatalogConnector {
  readonly source = 'CUSTOM_SUPPLY_CHAIN';
  private readonly base: string;
  private readonly token?: string;
  private readonly timeoutMs: number;

  constructor(cfg: CustomChannelConfig, private readonly fetchImpl: typeof fetch = fetch) {
    const url = (cfg.baseUrl || '').trim().replace(/\/+$/, '');
    if (!/^https?:\/\//i.test(url)) throw ConnectorError.invalidRequest('自定义渠道地址必须以 http:// 或 https:// 开头');
    this.base = url;
    this.token = cfg.token;
    this.timeoutMs = cfg.timeoutMs ?? 15_000;
  }

  private async request<T>(path: string, init?: RequestInit & { allow404?: boolean }): Promise<T | null> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.timeoutMs);
    try {
      const res = await this.fetchImpl(`${this.base}${path}`, {
        ...init,
        signal: controller.signal,
        headers: {
          Accept: 'application/json',
          ...(init?.body ? { 'Content-Type': 'application/json' } : {}),
          ...(this.token ? { Authorization: `Bearer ${this.token}` } : {}),
          ...(init?.headers ?? {}),
        },
      });
      if (res.status === 404 && init?.allow404) return null;
      if (res.status === 401 || res.status === 403) throw ConnectorError.unauthorized('自定义渠道鉴权失败，请检查 Token');
      if (res.status === 429) throw ConnectorError.rateLimited('自定义渠道限流');
      if (res.status === 404) throw new ConnectorError('自定义渠道返回 404', 'NOT_FOUND', false);
      if (res.status === 409) throw new ConnectorError('自定义渠道幂等冲突', 'IDEMPOTENCY_CONFLICT', false);
      if (!res.ok) throw ConnectorError.system(`自定义渠道 HTTP ${res.status}`);
      const text = await res.text();
      if (!text) return {} as T;
      try {
        return JSON.parse(text) as T;
      } catch {
        throw new ConnectorError('自定义渠道返回内容不是合法 JSON', 'UNREADABLE', false);
      }
    } catch (error) {
      if (error instanceof ConnectorError) throw error;
      if ((error as Error)?.name === 'AbortError') throw ConnectorError.timeout('自定义渠道请求超时');
      throw ConnectorError.network(`自定义渠道网络错误：${(error as Error)?.message ?? '未知'}`);
    } finally {
      clearTimeout(timer);
    }
  }

  private normalizeOrder(json: { orderNumber?: string; status?: string; createdAt?: string }): SupplierOrderRecord {
    if (!json.orderNumber || !json.status || !ORDER_STATUSES.has(json.status)) {
      throw new ConnectorError('自定义渠道订单字段不完整或状态非法', 'UNREADABLE', false);
    }
    return {
      supplierOrderNumber: json.orderNumber,
      status: json.status as SupplierOrderRecord['status'],
      createdAt: json.createdAt || new Date().toISOString(),
    };
  }

  describeCapabilities(): SupplierConnectorCapabilities & CatalogConnectorCapabilities {
    const supported = { status: 'supported' as const };
    return {
      idempotentCreate: true,
      authorize: supported,
      testConnection: supported,
      createPurchaseOrder: supported,
      getPurchaseOrderStatus: supported,
      purchaseOrderExists: supported,
      queryInventory: supported,
      cancelPurchaseOrder: supported,
      fetchShipment: supported,
      fetchProducts: supported,
      fetchInventory: supported,
      fetchPricing: supported,
    };
  }

  async testConnection(): Promise<ConnectorOperationResult<ConnectorTestResult>> {
    return executeConnectorOperation(async () => {
      await this.request('/api/v1/ping');
      return { checkedAt: new Date().toISOString() };
    });
  }

  async createPurchaseOrder(input: CreateSupplierOrderInput): Promise<ConnectorOperationResult<SupplierOrderRecord>> {
    return executeConnectorOperation(async () => {
      if (!input.items.length) throw ConnectorError.invalidRequest('采购明细为空');
      const json = await this.request<{ orderNumber?: string; status?: string; createdAt?: string }>('/api/v1/orders', {
        method: 'POST',
        headers: { 'Idempotency-Key': input.idempotencyKey },
        body: JSON.stringify({
          orderKey: input.idempotencyKey,
          currency: input.currency,
          items: input.items.map((i) => ({ productId: i.supplierProductId, title: i.title, quantity: i.quantity, costPrice: i.costPrice })),
        }),
      });
      return this.normalizeOrder(json ?? {});
    });
  }

  async getPurchaseOrderStatus(idempotencyKey: string): Promise<ConnectorOperationResult<SupplierOrderRecord>> {
    return executeConnectorOperation(async () => {
      const json = await this.request<{ orderNumber?: string; status?: string; createdAt?: string }>(
        `/api/v1/orders/by-key/${encodeURIComponent(idempotencyKey)}`,
      );
      return this.normalizeOrder(json ?? {});
    });
  }

  async purchaseOrderExists(idempotencyKey: string): Promise<ConnectorOperationResult<PurchaseOrderExistenceRecord>> {
    return executeConnectorOperation(async () => {
      const json = await this.request<{ orderNumber?: string; status?: string }>(
        `/api/v1/orders/by-key/${encodeURIComponent(idempotencyKey)}`,
        { allow404: true },
      );
      if (!json) return { exists: false, reason: 'NOT_FOUND', checkedAt: new Date().toISOString() };
      const order = this.normalizeOrder({ ...json, createdAt: new Date().toISOString() });
      return { exists: true, supplierOrderNumber: order.supplierOrderNumber, status: order.status, checkedAt: new Date().toISOString() };
    });
  }

  async queryInventory(supplierProductId: string): Promise<ConnectorOperationResult<RemoteInventory>> {
    return executeConnectorOperation(async () => {
      const json = await this.request<{ quantity?: number }>(
        `/api/v1/products/${encodeURIComponent(supplierProductId)}/inventory`,
      );
      const quantity = Number(json?.quantity);
      if (!Number.isInteger(quantity) || quantity < 0) throw new ConnectorError('自定义渠道库存字段非法', 'UNREADABLE', false);
      return { supplierProductId, quantity, observedAt: new Date().toISOString() };
    });
  }

  async supportsCancel(): Promise<boolean> {
    return true;
  }

  async cancelPurchaseOrder(input: { idempotencyKey: string; reason?: string }): Promise<ConnectorOperationResult<never>> {
    return executeConnectorOperation(async () => {
      await this.request(`/api/v1/orders/by-key/${encodeURIComponent(input.idempotencyKey)}/cancel`, {
        method: 'POST',
        body: JSON.stringify({ reason: input.reason ?? '' }),
      });
      return undefined as never;
    });
  }

  async fetchShipment(input: { idempotencyKey: string }): Promise<ConnectorOperationResult<ShipmentRecord>> {
    return executeConnectorOperation(async () => {
      const json = await this.request<{ carrier?: string; trackingNumber?: string; status?: string; shippedAt?: string; deliveredAt?: string }>(
        `/api/v1/orders/by-key/${encodeURIComponent(input.idempotencyKey)}/shipment`,
      );
      if (!json?.carrier || !json.trackingNumber || !json.status || !SHIPMENT_STATUSES.has(json.status)) {
        throw new ConnectorError('自定义渠道物流字段不完整', 'UNREADABLE', false);
      }
      return {
        carrier: json.carrier,
        trackingNumber: json.trackingNumber,
        status: json.status as ShipmentRecord['status'],
        shippedAt: json.shippedAt,
        deliveredAt: json.deliveredAt,
      };
    });
  }

  // ── CatalogConnector ─────────────────────────────────
  async listProducts(input: { cursor?: string; pageSize?: number } = {}): Promise<{ items: Array<RemoteProduct & { minOrderQty?: number; quantity?: number }>; nextCursor?: string }> {
    const page = Number(input.cursor || '1') || 1;
    const pageSize = Math.min(Math.max(input.pageSize ?? 50, 1), 200);
    const json = await this.request<{ items?: Array<{ productId?: string; title?: string; costPrice?: string | number; currency?: string; minOrderQty?: number; quantity?: number }>; nextCursor?: string }>(
      `/api/v1/products?page=${page}&pageSize=${pageSize}`,
    );
    const items = (json?.items ?? []).map((p) => {
      if (!p.productId || !p.title || p.costPrice === undefined || p.costPrice === null) {
        throw new ConnectorError('自定义渠道商品字段不完整', 'UNREADABLE', false);
      }
      return {
        supplierProductId: String(p.productId),
        title: p.title,
        costPrice: String(p.costPrice),
        currency: (p.currency || 'CNY').toUpperCase(),
        minOrderQty: p.minOrderQty,
        quantity: p.quantity,
      };
    });
    return { items, nextCursor: json?.nextCursor };
  }

  async getProduct(supplierProductId: string): Promise<ConnectorOperationResult<RemoteProduct>> {
    return executeConnectorOperation(async () => {
      const json = await this.request<{ productId?: string; title?: string; costPrice?: string | number; currency?: string }>(
        `/api/v1/products/${encodeURIComponent(supplierProductId)}`,
      );
      if (!json?.productId || !json.title || json.costPrice === undefined || json.costPrice === null) {
        throw new ConnectorError('自定义渠道商品字段不完整', 'UNREADABLE', false);
      }
      return { supplierProductId: String(json.productId), title: json.title, costPrice: String(json.costPrice), currency: (json.currency || 'CNY').toUpperCase() };
    });
  }

  async getProductPricing(supplierProductId: string): Promise<ConnectorOperationResult<RemoteProductPrice>> {
    return executeConnectorOperation(async () => {
      const product = await this.request<{ costPrice?: string | number; currency?: string }>(
        `/api/v1/products/${encodeURIComponent(supplierProductId)}`,
      );
      if (product?.costPrice === undefined || product?.costPrice === null) throw new ConnectorError('自定义渠道价格字段缺失', 'UNREADABLE', false);
      return { supplierProductId, costPrice: String(product.costPrice), currency: (product.currency || 'CNY').toUpperCase(), observedAt: new Date().toISOString() };
    });
  }
}
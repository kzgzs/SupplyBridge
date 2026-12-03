// SupplyBridge (c) 2026 www.djkz.top | 开发者: 微信 XTZDDJ / QQ 248197309 / admin@djkz.top
import {
  ConnectorError,
  executeConnectorOperation,
  type CapabilityDescriptor,
  type ConnectorOperationResult,
  type ConnectorTestResult,
} from './connector-sdk';
import { PddStorefrontConnector, TaobaoStorefrontConnector, TikTokShopStorefrontConnector } from './marketplace-connectors';

/** 第八十九/九十阶段：卖货端（storefront）连接器抽象。
 *  与供应商连接器对称：WooCommerce/Shopify/TikTok/淘宝/拼多多/通用/人工 统一接口，
 *  复用 connector-sdk 的能力描述与错误归一，保证多平台扩展不改动内核。 */
export interface StorefrontOrderItem {
  externalSku: string;
  quantity: number;
  salePrice: string;
}
export interface StorefrontOrder {
  externalOrderId: string;
  status: string;
  currency: string;
  totalSaleAmount: string;
  items: StorefrontOrderItem[];
  placedAt: string;
}
export interface StorefrontCapabilities {
  testConnection: CapabilityDescriptor;
  fetchOrders: CapabilityDescriptor;
  pushShipment: CapabilityDescriptor;
  updateInventory: CapabilityDescriptor;
  updatePrice: CapabilityDescriptor;
}
export interface StorefrontConnector {
  describeCapabilities(): StorefrontCapabilities;
  testConnection(input: { tenantId: string; storeId: string }): Promise<ConnectorOperationResult<ConnectorTestResult>>;
  fetchOrders(input: { storeId: string; since?: string }): Promise<ConnectorOperationResult<StorefrontOrder[]>>;
  pushShipment(input: { storeId: string; externalOrderId: string; carrier: string; trackingNumber: string }): Promise<ConnectorOperationResult<never>>;
  updateInventory(input: { storeId: string; externalSku: string; quantity: number }): Promise<ConnectorOperationResult<never>>;
  updatePrice(input: { storeId: string; externalSku: string; price: string }): Promise<ConnectorOperationResult<never>>;
}

const MANUAL: CapabilityDescriptor = { status: 'requires_manual', reason: '该平台需人工/插件处理' };
const SUPPORTED: CapabilityDescriptor = { status: 'supported' };
const UNSUPPORTED: CapabilityDescriptor = { status: 'unsupported', reason: '订单经 webhook 推送，无需拉取' };

/** 人工平台：全部能力 requires_manual（失败关闭，不静默成功）。 */
export class ManualStorefrontConnector implements StorefrontConnector {
  describeCapabilities(): StorefrontCapabilities {
    return { testConnection: MANUAL, fetchOrders: MANUAL, pushShipment: MANUAL, updateInventory: MANUAL, updatePrice: MANUAL };
  }
  private manual<T>(): Promise<ConnectorOperationResult<T>> {
    return Promise.resolve({ status: 'requires_manual', code: 'REQUIRES_MANUAL', error: '人工平台', retryable: false });
  }
  testConnection() { return this.manual<ConnectorTestResult>(); }
  fetchOrders() { return this.manual<StorefrontOrder[]>(); }
  pushShipment() { return this.manual<never>(); }
  updateInventory() { return this.manual<never>(); }
  updatePrice() { return this.manual<never>(); }
}

/** 通用 webhook 平台（含 WooCommerce 插件链路）：订单靠 webhook 推送（fetchOrders unsupported），
 *  回写（物流/库存/价格）经配置的回调 URL POST；未配置则 requires_manual。 */
export class GenericWebhookStorefrontConnector implements StorefrontConnector {
  constructor(private readonly settings: { callbackUrl?: string; apiKey?: string } = {}) {}
  describeCapabilities(): StorefrontCapabilities {
    const write = this.settings.callbackUrl ? SUPPORTED : MANUAL;
    return { testConnection: this.settings.callbackUrl ? SUPPORTED : MANUAL, fetchOrders: UNSUPPORTED, pushShipment: write, updateInventory: write, updatePrice: write };
  }
  private async post(action: string, payload: Record<string, unknown>): Promise<void> {
    if (!this.settings.callbackUrl) throw ConnectorError.requiresManual('未配置回写回调');
    const res = await fetch(this.settings.callbackUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...(this.settings.apiKey ? { Authorization: `Bearer ${this.settings.apiKey}` } : {}) },
      body: JSON.stringify({ action, ...payload }),
    });
    if (!res.ok) throw ConnectorError.system(`storefront HTTP ${res.status}`);
  }
  testConnection(): Promise<ConnectorOperationResult<ConnectorTestResult>> {
    return executeConnectorOperation(async () => { await this.post('connect-test', {}); return { checkedAt: new Date().toISOString() }; });
  }
  fetchOrders(): Promise<ConnectorOperationResult<StorefrontOrder[]>> {
    return Promise.resolve({ status: 'unsupported', code: 'UNSUPPORTED', error: '订单经 webhook 推送', retryable: false });
  }
  pushShipment(input: { storeId: string; externalOrderId: string; carrier: string; trackingNumber: string }): Promise<ConnectorOperationResult<never>> {
    return executeConnectorOperation(async () => { await this.post('shipment', input); return undefined as never; });
  }
  updateInventory(input: { storeId: string; externalSku: string; quantity: number }): Promise<ConnectorOperationResult<never>> {
    return executeConnectorOperation(async () => { await this.post('inventory', input); return undefined as never; });
  }
  updatePrice(input: { storeId: string; externalSku: string; price: string }): Promise<ConnectorOperationResult<never>> {
    return executeConnectorOperation(async () => { await this.post('price', input); return undefined as never; });
  }
}

/** Shopify Admin REST 连接器：凭据门控 + 标准回写；商用前需按店铺 scope 联调。
 *  库存回写需 settings.locationId（店铺库存地点），缺失时如实 requires_manual。 */
export class ShopifyStorefrontConnector implements StorefrontConnector {
  constructor(private readonly settings: { shopDomain?: string; accessToken?: string; locationId?: string } = {}, private readonly fetchImpl: typeof fetch = fetch) {}
  private get ready(): boolean { return Boolean(this.settings.shopDomain && this.settings.accessToken); }
  describeCapabilities(): StorefrontCapabilities {
    const cap: CapabilityDescriptor = this.ready ? SUPPORTED : { status: 'unverified', reason: '缺少 Shopify 凭据' };
    return { testConnection: cap, fetchOrders: cap, pushShipment: cap, updateInventory: cap, updatePrice: cap };
  }
  private async api(path: string, init?: RequestInit): Promise<Record<string, unknown>> {
    if (!this.ready) throw ConnectorError.unauthorized('Shopify 凭据缺失');
    const res = await this.fetchImpl(`https://${this.settings.shopDomain}/admin/api/2024-10/${path}`, {
      ...init,
      headers: { 'Content-Type': 'application/json', 'X-Shopify-Access-Token': this.settings.accessToken!, ...(init?.headers ?? {}) },
    });
    if (res.status === 401) throw ConnectorError.unauthorized();
    if (res.status === 429) throw ConnectorError.rateLimited();
    if (!res.ok) throw ConnectorError.system(`Shopify HTTP ${res.status}`);
    return (await res.json()) as Record<string, unknown>;
  }
  testConnection(): Promise<ConnectorOperationResult<ConnectorTestResult>> {
    return executeConnectorOperation(async () => { await this.api('shop.json'); return { checkedAt: new Date().toISOString() }; });
  }
  fetchOrders(input: { storeId: string; since?: string }): Promise<ConnectorOperationResult<StorefrontOrder[]>> {
    return executeConnectorOperation(async () => {
      const qs = new URLSearchParams({ status: 'any', ...(input.since ? { updated_at_min: input.since } : {}) }).toString();
      const json = await this.api(`orders.json?${qs}`);
      const orders = (json.orders as Array<Record<string, unknown>> | undefined) ?? [];
      return orders.map((o) => ({
        externalOrderId: String(o.id),
        status: String(o.financial_status ?? ''),
        currency: String(o.currency ?? 'USD'),
        totalSaleAmount: String(o.total_price ?? '0'),
        items: ((o.line_items as Array<Record<string, unknown>> | undefined) ?? []).map((li) => ({
          externalSku: String(li.sku ?? li.variant_id ?? ''),
          quantity: Number(li.quantity ?? 0),
          salePrice: String(li.price ?? '0'),
        })),
        placedAt: String(o.created_at ?? new Date().toISOString()),
      }));
    });
  }
  pushShipment(input: { storeId: string; externalOrderId: string; carrier: string; trackingNumber: string }): Promise<ConnectorOperationResult<never>> {
    return executeConnectorOperation(async () => {
      await this.api(`orders/${input.externalOrderId}/fulfillments.json`, {
        method: 'POST',
        body: JSON.stringify({ fulfillment: { tracking_number: input.trackingNumber, tracking_company: input.carrier } }),
      });
      return undefined as never;
    });
  }
  updateInventory(input: { storeId: string; externalSku: string; quantity: number }): Promise<ConnectorOperationResult<never>> {
    if (!this.settings.locationId) {
      return Promise.resolve({ status: 'requires_manual', code: 'REQUIRES_MANUAL', error: '未配置 Shopify locationId，无法定位库存地点', retryable: false });
    }
    return executeConnectorOperation(async () => {
      const variantJson = await this.api(`variants/${input.externalSku}.json`);
      const inventoryItemId = (variantJson.variant as Record<string, unknown> | undefined)?.inventory_item_id;
      if (!inventoryItemId) throw ConnectorError.system('variant 未返回 inventory_item_id');
      await this.api('inventory_levels/set.json', {
        method: 'POST',
        body: JSON.stringify({ location_id: Number(this.settings.locationId), inventory_item_id: inventoryItemId, available: input.quantity }),
      });
      return undefined as never;
    });
  }
  updatePrice(input: { storeId: string; externalSku: string; price: string }): Promise<ConnectorOperationResult<never>> {
    return executeConnectorOperation(async () => {
      await this.api(`variants/${input.externalSku}.json`, { method: 'PUT', body: JSON.stringify({ variant: { id: input.externalSku, price: input.price } }) });
      return undefined as never;
    });
  }
}

/** 按平台路由 storefront 连接器（多平台扩展入口）。 */
export function getStorefrontConnector(platform: string, settings: Record<string, unknown> = {}): StorefrontConnector {
  switch (platform) {
    case 'SHOPIFY':
      return new ShopifyStorefrontConnector({
        shopDomain: settings.shopDomain as string | undefined,
        accessToken: settings.accessToken as string | undefined,
        locationId: settings.locationId as string | undefined,
      });
    case 'TIKTOK':
      return new TikTokShopStorefrontConnector({
        appKey: settings.appKey as string | undefined,
        appSecret: settings.appSecret as string | undefined,
        accessToken: settings.accessToken as string | undefined,
        shopCipher: settings.shopCipher as string | undefined,
      });
    case 'TAOBAO':
      return new TaobaoStorefrontConnector({
        appKey: settings.appKey as string | undefined,
        appSecret: settings.appSecret as string | undefined,
        sessionKey: settings.sessionKey as string | undefined,
      });
    case 'PDD':
      return new PddStorefrontConnector({
        clientId: settings.clientId as string | undefined,
        clientSecret: settings.clientSecret as string | undefined,
        accessToken: settings.accessToken as string | undefined,
      });
    case 'WOOCOMMERCE':
    case 'GENERIC':
      return new GenericWebhookStorefrontConnector({ callbackUrl: settings.callbackUrl as string | undefined, apiKey: settings.apiKey as string | undefined });
    default:
      return new ManualStorefrontConnector();
  }
}
// SupplyBridge (c) 2026 www.djkz.top | 开发者: 微信 XTZDDJ / QQ 248197309 / admin@djkz.top
import { createHash, createHmac } from 'node:crypto';
import {
  ConnectorError,
  executeConnectorOperation,
  type CapabilityDescriptor,
  type ConnectorOperationResult,
  type ConnectorTestResult,
} from './connector-sdk';
import type { StorefrontCapabilities, StorefrontConnector, StorefrontOrder } from './storefront-connectors';

/** 第九十阶段：TikTok Shop / 淘宝 TOP / 拼多多 卖货端连接器接口层。
 *  纪律：凭据缺失失败关闭（UNAUTHORIZED），不静默降级、不 MOCK 伪装真实成功；
 *  能力一律 unverified（接口就绪，待真实凭据联调后才允许标 supported）。
 *  签名/端点按各平台公开协议实现骨架，字段映射以联调为准。 */

const PENDING: CapabilityDescriptor = { status: 'unverified', reason: '接口就绪，待真实凭据联调' };
const NO_CRED: CapabilityDescriptor = { status: 'unverified', reason: '缺少平台凭据，失败关闭' };

function caps(ready: boolean): StorefrontCapabilities {
  const cap = ready ? PENDING : NO_CRED;
  return { testConnection: cap, fetchOrders: cap, pushShipment: cap, updateInventory: cap, updatePrice: cap };
}

async function httpJson(res: Response): Promise<Record<string, unknown>> {
  if (res.status === 401 || res.status === 403) throw ConnectorError.unauthorized(`平台 HTTP ${res.status}`);
  if (res.status === 429) throw ConnectorError.rateLimited();
  if (!res.ok) throw ConnectorError.system(`平台 HTTP ${res.status}`);
  return (await res.json()) as Record<string, unknown>;
}

/** TOP/拼多多共用签名：md5(secret + 按 key 排序的 k+v 拼接 + secret) 大写。 */
function topStyleSign(secret: string, params: Record<string, string>): string {
  const joined = Object.keys(params)
    .sort()
    .map((k) => `${k}${params[k]}`)
    .join('');
  return createHash('md5').update(`${secret}${joined}${secret}`, 'utf8').digest('hex').toUpperCase();
}

// ---------------- TikTok Shop ----------------

export interface TikTokShopSettings {
  appKey?: string;
  appSecret?: string;
  accessToken?: string;
  shopCipher?: string;
  baseUrl?: string;
}

/** TikTok Shop Open API（202309 版本）。
 *  签名：HMAC-SHA256(appSecret, appSecret + path + 排序query(不含 sign/access_token) + body + appSecret)。
 *  库存/价格 externalSku 约定为 "productId:skuId"（平台要求商品+SKU 双 ID）。 */
export class TikTokShopStorefrontConnector implements StorefrontConnector {
  constructor(private readonly settings: TikTokShopSettings = {}, private readonly fetchImpl: typeof fetch = fetch) {}

  private get ready(): boolean {
    return Boolean(this.settings.appKey && this.settings.appSecret && this.settings.accessToken);
  }

  describeCapabilities(): StorefrontCapabilities {
    return caps(this.ready);
  }

  private sign(path: string, query: Record<string, string>, body?: string): string {
    const joined = Object.keys(query)
      .filter((k) => k !== 'sign' && k !== 'access_token')
      .sort()
      .map((k) => `${k}${query[k]}`)
      .join('');
    const base = `${this.settings.appSecret}${path}${joined}${body ?? ''}${this.settings.appSecret}`;
    return createHmac('sha256', this.settings.appSecret!).update(base, 'utf8').digest('hex');
  }

  private async api(path: string, opts: { method?: 'GET' | 'POST'; query?: Record<string, string>; body?: Record<string, unknown> } = {}): Promise<Record<string, unknown>> {
    if (!this.ready) throw ConnectorError.unauthorized('TikTok Shop 凭据缺失');
    const query: Record<string, string> = {
      app_key: this.settings.appKey!,
      timestamp: String(Math.floor(Date.now() / 1000)),
      ...(this.settings.shopCipher ? { shop_cipher: this.settings.shopCipher } : {}),
      ...(opts.query ?? {}),
    };
    const bodyStr = opts.body ? JSON.stringify(opts.body) : undefined;
    query.sign = this.sign(path, query, bodyStr);
    const qs = new URLSearchParams(query).toString();
    const res = await this.fetchImpl(`${this.settings.baseUrl ?? 'https://open-api.tiktokglobalshop.com'}${path}?${qs}`, {
      method: opts.method ?? 'GET',
      headers: { 'Content-Type': 'application/json', 'x-tts-access-token': this.settings.accessToken! },
      ...(bodyStr ? { body: bodyStr } : {}),
    });
    const json = await httpJson(res);
    if (Number(json.code ?? 0) !== 0) {
      const code = Number(json.code);
      if (code === 105000 || code === 105001) throw ConnectorError.unauthorized(String(json.message ?? 'token 无效'));
      if (code === 105002) throw ConnectorError.rateLimited();
      throw ConnectorError.system(`TikTok code=${code} ${String(json.message ?? '')}`);
    }
    return (json.data as Record<string, unknown> | undefined) ?? {};
  }

  testConnection(): Promise<ConnectorOperationResult<ConnectorTestResult>> {
    return executeConnectorOperation(async () => {
      await this.api('/authorization/202309/shops');
      return { checkedAt: new Date().toISOString() };
    });
  }

  fetchOrders(input: { storeId: string; since?: string }): Promise<ConnectorOperationResult<StorefrontOrder[]>> {
    return executeConnectorOperation(async () => {
      const data = await this.api('/order/202309/orders/search', {
        method: 'POST',
        query: { page_size: '50' },
        body: input.since ? { update_time_ge: Math.floor(new Date(input.since).getTime() / 1000) } : {},
      });
      const orders = (data.orders as Array<Record<string, unknown>> | undefined) ?? [];
      return orders.map((o) => {
        const payment = (o.payment as Record<string, unknown> | undefined) ?? {};
        return {
          externalOrderId: String(o.id ?? ''),
          status: String(o.status ?? ''),
          currency: String(payment.currency ?? 'USD'),
          totalSaleAmount: String(payment.total_amount ?? '0'),
          items: ((o.line_items as Array<Record<string, unknown>> | undefined) ?? []).map((li) => ({
            externalSku: `${String(li.product_id ?? '')}:${String(li.sku_id ?? '')}`,
            quantity: Number(li.quantity ?? 1),
            salePrice: String(li.sale_price ?? '0'),
          })),
          placedAt: new Date(Number(o.create_time ?? 0) * 1000).toISOString(),
        };
      });
    });
  }

  pushShipment(input: { storeId: string; externalOrderId: string; carrier: string; trackingNumber: string }): Promise<ConnectorOperationResult<never>> {
    return executeConnectorOperation(async () => {
      const packages = await this.api(`/fulfillment/202309/orders/${input.externalOrderId}/packages`);
      const list = (packages.packages as Array<Record<string, unknown>> | undefined) ?? [];
      const pkg = list[0];
      if (!pkg?.id) throw ConnectorError.invalidRequest('订单无待发货包裹，需先在平台生成包裹');
      await this.api(`/fulfillment/202309/packages/${String(pkg.id)}/ship`, {
        method: 'POST',
        body: { tracking_number: input.trackingNumber, provider_id: input.carrier },
      });
      return undefined as never;
    });
  }

  private splitSku(externalSku: string): { productId: string; skuId: string } {
    const [productId, skuId] = externalSku.split(':');
    if (!productId || !skuId) throw ConnectorError.invalidRequest('externalSku 须为 "productId:skuId"');
    return { productId, skuId };
  }

  updateInventory(input: { storeId: string; externalSku: string; quantity: number }): Promise<ConnectorOperationResult<never>> {
    return executeConnectorOperation(async () => {
      const { productId, skuId } = this.splitSku(input.externalSku);
      await this.api(`/product/202309/products/${productId}/inventory/update`, {
        method: 'POST',
        body: { skus: [{ id: skuId, inventory: [{ quantity: input.quantity }] }] },
      });
      return undefined as never;
    });
  }

  updatePrice(input: { storeId: string; externalSku: string; price: string }): Promise<ConnectorOperationResult<never>> {
    return executeConnectorOperation(async () => {
      const { productId, skuId } = this.splitSku(input.externalSku);
      await this.api(`/product/202309/products/${productId}/prices/update`, {
        method: 'POST',
        body: { skus: [{ id: skuId, price: { amount: input.price } }] },
      });
      return undefined as never;
    });
  }
}

// ---------------- 淘宝 TOP ----------------

export interface TaobaoSettings {
  appKey?: string;
  appSecret?: string;
  sessionKey?: string;
  baseUrl?: string;
}

/** 淘宝开放平台 TOP 协议（md5 签名）。字段映射以真实联调为准。 */
export class TaobaoStorefrontConnector implements StorefrontConnector {
  constructor(private readonly settings: TaobaoSettings = {}, private readonly fetchImpl: typeof fetch = fetch) {}

  private get ready(): boolean {
    return Boolean(this.settings.appKey && this.settings.appSecret && this.settings.sessionKey);
  }

  describeCapabilities(): StorefrontCapabilities {
    return caps(this.ready);
  }

  private async api(method: string, bizParams: Record<string, string>): Promise<Record<string, unknown>> {
    if (!this.ready) throw ConnectorError.unauthorized('淘宝 TOP 凭据缺失');
    const params: Record<string, string> = {
      method,
      app_key: this.settings.appKey!,
      session: this.settings.sessionKey!,
      timestamp: new Date().toISOString().replace('T', ' ').slice(0, 19),
      format: 'json',
      v: '2.0',
      sign_method: 'md5',
      ...bizParams,
    };
    params.sign = topStyleSign(this.settings.appSecret!, params);
    const res = await this.fetchImpl(this.settings.baseUrl ?? 'https://eco.taobao.com/router/rest', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams(params).toString(),
    });
    const json = await httpJson(res);
    const err = json.error_response as Record<string, unknown> | undefined;
    if (err) {
      const sub = String(err.sub_code ?? '');
      if (sub.includes('session') || sub.includes('signature') || Number(err.code) === 27) {
        throw ConnectorError.unauthorized(String(err.sub_msg ?? err.msg ?? 'session 无效'));
      }
      if (Number(err.code) === 7) throw ConnectorError.rateLimited();
      throw ConnectorError.system(`TOP ${String(err.code ?? '')} ${sub}`);
    }
    return json;
  }

  testConnection(): Promise<ConnectorOperationResult<ConnectorTestResult>> {
    return executeConnectorOperation(async () => {
      await this.api('taobao.time.get', {});
      return { checkedAt: new Date().toISOString() };
    });
  }

  fetchOrders(input: { storeId: string; since?: string }): Promise<ConnectorOperationResult<StorefrontOrder[]>> {
    return executeConnectorOperation(async () => {
      const json = await this.api('taobao.trades.sold.get', {
        fields: 'tid,status,payment,created,orders',
        page_size: '50',
        ...(input.since ? { start_created: input.since.replace('T', ' ').slice(0, 19) } : {}),
      });
      const wrap = (json.trades_sold_get_response as Record<string, unknown> | undefined) ?? {};
      const trades = ((wrap.trades as Record<string, unknown> | undefined)?.trade as Array<Record<string, unknown>> | undefined) ?? [];
      return trades.map((t) => ({
        externalOrderId: String(t.tid ?? ''),
        status: String(t.status ?? ''),
        currency: 'CNY',
        totalSaleAmount: String(t.payment ?? '0'),
        items: (((t.orders as Record<string, unknown> | undefined)?.order as Array<Record<string, unknown>> | undefined) ?? []).map((o) => ({
          externalSku: String(o.outer_sku_id ?? o.outer_iid ?? ''),
          quantity: Number(o.num ?? 0),
          salePrice: String(o.price ?? '0'),
        })),
        placedAt: String(t.created ?? new Date().toISOString()),
      }));
    });
  }

  pushShipment(input: { storeId: string; externalOrderId: string; carrier: string; trackingNumber: string }): Promise<ConnectorOperationResult<never>> {
    return executeConnectorOperation(async () => {
      await this.api('taobao.logistics.online.send', {
        tid: input.externalOrderId,
        company_code: input.carrier,
        out_sid: input.trackingNumber,
      });
      return undefined as never;
    });
  }

  updateInventory(input: { storeId: string; externalSku: string; quantity: number }): Promise<ConnectorOperationResult<never>> {
    return executeConnectorOperation(async () => {
      await this.api('taobao.item.quantity.update', { outer_id: input.externalSku, quantity: String(input.quantity), type: '2' });
      return undefined as never;
    });
  }

  updatePrice(input: { storeId: string; externalSku: string; price: string }): Promise<ConnectorOperationResult<never>> {
    return executeConnectorOperation(async () => {
      await this.api('taobao.item.update', { outer_id: input.externalSku, price: input.price });
      return undefined as never;
    });
  }
}

// ---------------- 拼多多 ----------------

export interface PddSettings {
  clientId?: string;
  clientSecret?: string;
  accessToken?: string;
  baseUrl?: string;
}

/** 拼多多开放平台（md5 签名，type=JSON POST）。字段映射以真实联调为准。 */
export class PddStorefrontConnector implements StorefrontConnector {
  constructor(private readonly settings: PddSettings = {}, private readonly fetchImpl: typeof fetch = fetch) {}

  private get ready(): boolean {
    return Boolean(this.settings.clientId && this.settings.clientSecret && this.settings.accessToken);
  }

  describeCapabilities(): StorefrontCapabilities {
    return caps(this.ready);
  }

  private async api(type: string, bizParams: Record<string, unknown>): Promise<Record<string, unknown>> {
    if (!this.ready) throw ConnectorError.unauthorized('拼多多凭据缺失');
    const params: Record<string, string> = {
      type,
      client_id: this.settings.clientId!,
      access_token: this.settings.accessToken!,
      timestamp: String(Math.floor(Date.now() / 1000)),
      data_type: 'JSON',
      ...Object.fromEntries(Object.entries(bizParams).map(([k, v]) => [k, typeof v === 'string' ? v : JSON.stringify(v)])),
    };
    params.sign = topStyleSign(this.settings.clientSecret!, params);
    const res = await this.fetchImpl(this.settings.baseUrl ?? 'https://gw-api.pinduoduo.com/api/router', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams(params).toString(),
    });
    const json = await httpJson(res);
    const err = json.error_response as Record<string, unknown> | undefined;
    if (err) {
      const code = Number(err.error_code ?? 0);
      if (code === 10019 || code === 10018) throw ConnectorError.unauthorized(String(err.error_msg ?? 'access_token 无效'));
      if (code === 10000) throw ConnectorError.rateLimited();
      throw ConnectorError.system(`PDD ${code} ${String(err.error_msg ?? '')}`);
    }
    return json;
  }

  testConnection(): Promise<ConnectorOperationResult<ConnectorTestResult>> {
    return executeConnectorOperation(async () => {
      await this.api('pdd.order.list.get', { page: 1, page_size: 1 });
      return { checkedAt: new Date().toISOString() };
    });
  }

  fetchOrders(input: { storeId: string; since?: string }): Promise<ConnectorOperationResult<StorefrontOrder[]>> {
    return executeConnectorOperation(async () => {
      const json = await this.api('pdd.order.list.get', {
        page: 1,
        page_size: 50,
        ...(input.since
          ? {
              start_updated_at: Math.floor(new Date(input.since).getTime() / 1000),
              end_updated_at: Math.floor(Date.now() / 1000),
            }
          : {}),
      });
      const wrap = (json.order_list_get_response as Record<string, unknown> | undefined) ?? {};
      const list = (wrap.order_list as Array<Record<string, unknown>> | undefined) ?? [];
      return list.map((o) => ({
        externalOrderId: String(o.order_sn ?? ''),
        status: String(o.order_status ?? ''),
        currency: 'CNY',
        totalSaleAmount: String(o.goods_amount ?? o.pay_amount ?? '0'),
        items: ((o.item_list as Array<Record<string, unknown>> | undefined) ?? []).map((li) => ({
          externalSku: String(li.outer_id ?? li.sku_id ?? ''),
          quantity: Number(li.goods_count ?? 0),
          salePrice: String(li.goods_price ?? '0'),
        })),
        placedAt: new Date(Number(o.created_time ?? 0) * 1000).toISOString(),
      }));
    });
  }

  pushShipment(input: { storeId: string; externalOrderId: string; carrier: string; trackingNumber: string }): Promise<ConnectorOperationResult<never>> {
    return executeConnectorOperation(async () => {
      await this.api('pdd.logistics.online.send', {
        order_sn: input.externalOrderId,
        logistics_id: input.carrier,
        tracking_number: input.trackingNumber,
      });
      return undefined as never;
    });
  }

  updateInventory(input: { storeId: string; externalSku: string; quantity: number }): Promise<ConnectorOperationResult<never>> {
    return executeConnectorOperation(async () => {
      await this.api('pdd.goods.sku.quantity.update', { outer_id: input.externalSku, quantity: input.quantity });
      return undefined as never;
    });
  }

  updatePrice(input: { storeId: string; externalSku: string; price: string }): Promise<ConnectorOperationResult<never>> {
    return executeConnectorOperation(async () => {
      await this.api('pdd.goods.sku.price.update', { outer_id: input.externalSku, market_price: input.price });
      return undefined as never;
    });
  }
}
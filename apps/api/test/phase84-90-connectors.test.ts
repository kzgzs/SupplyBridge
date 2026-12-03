// SupplyBridge (c) 2026 www.djkz.top | 开发者: 微信 XTZDDJ / QQ 248197309 / admin@djkz.top
// 第八十四/八十九/九十阶段连接器契约测试：官方1688签名/门控/错误归一 + 多平台 storefront 抽象。
// 全部使用 mock fetch，离线可测；真实凭据联调属部署事项。
import { afterEach, describe, expect, it, vi } from 'vitest';
import { OfficialAlibaba1688Connector, signAopRequest, buildAopUrlPath } from '../src/connectors/official-alibaba-1688.connector';
import { ManualStorefrontConnector, GenericWebhookStorefrontConnector, ShopifyStorefrontConnector, getStorefrontConnector } from '../src/connectors/storefront-connectors';
import { PddStorefrontConnector, TaobaoStorefrontConnector, TikTokShopStorefrontConnector } from '../src/connectors/marketplace-connectors';

afterEach(() => vi.unstubAllGlobals());

const creds = { appKey: 'ak', appSecret: 'as', accessToken: 'token' };
const okJson = (obj: unknown) => vi.fn(async () => ({ ok: true, status: 200, json: async () => obj }));

describe('官方1688连接器', () => {
  it('签名确定性向量', () => {
    const path = buildAopUrlPath('system', 'currentTime', 'ak');
    expect(path).toBe('/openapi/param2/1/system/currentTime/ak');
    const sig = signAopRequest(path, { b: '2', a: '1' }, 'as');
    expect(sig).toBe(signAopRequest(path, { a: '1', b: '2' }, 'as')); // 排序无关
    expect(sig).toMatch(/^[0-9A-F]{40}$/);
  });
  it('无凭据能力 unverified 且建单失败关闭', async () => {
    const c = new OfficialAlibaba1688Connector(null);
    expect(c.describeCapabilities().createPurchaseOrder.status).toBe('unverified');
    const r = await c.createPurchaseOrder({ idempotencyKey: 'k', tenantId: 't', purchaseOrderId: 'p', supplierId: 's', currency: 'CNY', mode: 'GENERAL', items: [] });
    expect(r.status).toBe('failed');
    if (r.status === 'failed') expect(r.code).toBe('UNAUTHORIZED');
  });
  it('有凭据建单成功并携带签名', async () => {
    const f = okJson({ orderId: '999' });
    vi.stubGlobal('fetch', f);
    const c = new OfficialAlibaba1688Connector(creds);
    const r = await c.createPurchaseOrder({ idempotencyKey: 'k', tenantId: 't', purchaseOrderId: 'p', supplierId: 's', currency: 'CNY', mode: 'GENERAL', items: [{ supplierProductId: 'o', title: 'x', quantity: 1, costPrice: '35' }] });
    expect(r.status).toBe('supported');
    if (r.status === 'supported') expect(r.data.supplierOrderNumber).toBe('999');
    const body = f.mock.calls[0][1].body as URLSearchParams;
    expect(body.get('_aop_signature')).toMatch(/^[0-9A-F]{40}$/);
    expect(body.get('access_token')).toBe('token');
  });
  it('401/429/超时 归一', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: false, status: 401, json: async () => ({}) })));
    let c = new OfficialAlibaba1688Connector(creds);
    let r = await c.testConnection({ tenantId: 't', supplierId: 's' });
    expect(r.status === 'failed' && r.code).toBe('UNAUTHORIZED');
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: false, status: 429, json: async () => ({}) })));
    r = await c.testConnection({ tenantId: 't', supplierId: 's' });
    expect(r.status === 'failed' && r.code).toBe('RATE_LIMITED');
    vi.stubGlobal('fetch', vi.fn(async () => { const e = new Error('aborted'); e.name = 'AbortError'; throw e; }));
    r = await c.testConnection({ tenantId: 't', supplierId: 's' });
    expect(r.status === 'failed' && r.code).toBe('TIMEOUT');
  });
  it('查无单号 => exists false NOT_FOUND', async () => {
    vi.stubGlobal('fetch', okJson({}));
    const c = new OfficialAlibaba1688Connector(creds);
    const r = await c.purchaseOrderExists('k');
    expect(r.status).toBe('supported');
    if (r.status === 'supported') { expect(r.data.exists).toBe(false); expect(r.data.reason).toBe('NOT_FOUND'); }
  });
});

describe('多平台 storefront 连接器', () => {
  it('人工平台全部 requires_manual', async () => {
    const m = new ManualStorefrontConnector();
    expect(m.describeCapabilities().pushShipment.status).toBe('requires_manual');
    const r = await m.pushShipment({ storeId: 's', externalOrderId: 'o', carrier: 'c', trackingNumber: 'n' });
    expect(r.status).toBe('requires_manual');
  });
  it('通用 webhook：未配置回写 manual，配置后 supported；fetchOrders unsupported', async () => {
    const g0 = new GenericWebhookStorefrontConnector({});
    expect((await g0.pushShipment({ storeId: 's', externalOrderId: 'o', carrier: 'c', trackingNumber: 'n' })).status).toBe('requires_manual');
    vi.stubGlobal('fetch', okJson({ ok: true }));
    const g = new GenericWebhookStorefrontConnector({ callbackUrl: 'https://x/cb', apiKey: 'k' });
    expect((await g.pushShipment({ storeId: 's', externalOrderId: 'o', carrier: 'c', trackingNumber: 'n' })).status).toBe('supported');
    expect((await g.fetchOrders({ storeId: 's' })).status).toBe('unsupported');
  });
  it('Shopify 门控 + 订单映射 + 限流', async () => {
    const s0 = new ShopifyStorefrontConnector({});
    expect(s0.describeCapabilities().fetchOrders.status).toBe('unverified');
    expect((await s0.testConnection({ tenantId: 't', storeId: 's' })).status).toBe('failed');
    vi.stubGlobal('fetch', okJson({ orders: [{ id: 1, financial_status: 'paid', currency: 'USD', total_price: '59.9', line_items: [{ sku: 'SKU1', quantity: 2, price: '29.95' }], created_at: '2026-11-22T00:00:00Z' }] }));
    const s = new ShopifyStorefrontConnector({ shopDomain: 'shop.myshopify.com', accessToken: 't' });
    const r = await s.fetchOrders({ storeId: 's' });
    expect(r.status).toBe('supported');
    if (r.status === 'supported') { expect(r.data[0].externalOrderId).toBe('1'); expect(r.data[0].items[0].externalSku).toBe('SKU1'); }
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: false, status: 429, json: async () => ({}) })));
    const s2 = new ShopifyStorefrontConnector({ shopDomain: 'shop.myshopify.com', accessToken: 't' });
    const r2 = await s2.fetchOrders({ storeId: 's' });
    expect(r2.status === 'failed' && r2.code).toBe('RATE_LIMITED');
  });
  it('平台路由', () => {
    expect(getStorefrontConnector('SHOPIFY')).toBeInstanceOf(ShopifyStorefrontConnector);
    expect(getStorefrontConnector('WOOCOMMERCE')).toBeInstanceOf(GenericWebhookStorefrontConnector);
    expect(getStorefrontConnector('TIKTOK')).toBeInstanceOf(TikTokShopStorefrontConnector);
    expect(getStorefrontConnector('TAOBAO')).toBeInstanceOf(TaobaoStorefrontConnector);
    expect(getStorefrontConnector('PDD')).toBeInstanceOf(PddStorefrontConnector);
    expect(getStorefrontConnector('UNKNOWN_PLATFORM')).toBeInstanceOf(ManualStorefrontConnector);
  });
});
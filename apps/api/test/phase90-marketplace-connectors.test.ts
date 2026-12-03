// SupplyBridge (c) 2026 www.djkz.top | 开发者: 微信 XTZDDJ / QQ 248197309 / admin@djkz.top
// 第九十阶段：TikTok/淘宝/拼多多 marketplace 连接器 + Shopify 库存回写 契约测试。
// 全部 mock fetch 离线可测；能力保持 unverified，真实凭据联调属部署事项，不 MOCK 伪装真实成功。
import { describe, expect, it, vi } from 'vitest';
import { createHash, createHmac } from 'node:crypto';
import { PddStorefrontConnector, TaobaoStorefrontConnector, TikTokShopStorefrontConnector } from '../src/connectors/marketplace-connectors';
import { ShopifyStorefrontConnector } from '../src/connectors/storefront-connectors';

const okJson = (obj: unknown) => vi.fn(async () => ({ ok: true, status: 200, json: async () => obj }));
const httpErr = (status: number) => vi.fn(async () => ({ ok: false, status, json: async () => ({}) }));

describe('TikTok Shop 连接器', () => {
  const creds = { appKey: 'ak', appSecret: 'as', accessToken: 'tk', shopCipher: 'sc' };

  it('无凭据失败关闭 UNAUTHORIZED，能力 unverified', async () => {
    const c = new TikTokShopStorefrontConnector({});
    expect(c.describeCapabilities().fetchOrders.status).toBe('unverified');
    const r = await c.fetchOrders({ storeId: 's' });
    expect(r.status === 'failed' && r.code).toBe('UNAUTHORIZED');
  });

  it('签名确定性：HMAC-SHA256(secret, secret+path+排序query+body+secret)', async () => {
    const f = okJson({ code: 0, data: { orders: [] } });
    const c = new TikTokShopStorefrontConnector(creds, f as unknown as typeof fetch);
    const r = await c.fetchOrders({ storeId: 's' });
    expect(r.status).toBe('supported');
    const url = new URL(String(f.mock.calls[0][0]));
    const q: Record<string, string> = {};
    url.searchParams.forEach((v, k) => { q[k] = v; });
    const body = String(f.mock.calls[0][1].body ?? '');
    const joined = Object.keys(q).filter((k) => k !== 'sign' && k !== 'access_token').sort().map((k) => `${k}${q[k]}`).join('');
    const expectSign = createHmac('sha256', 'as').update(`as${url.pathname}${joined}${body}as`, 'utf8').digest('hex');
    expect(q.sign).toBe(expectSign);
    expect(f.mock.calls[0][1].headers['x-tts-access-token']).toBe('tk');
  });

  it('订单映射 productId:skuId + 平台错误码归一', async () => {
    const f = okJson({ code: 0, data: { orders: [{ id: 'O1', status: 'COMPLETED', create_time: 1764700000, payment: { currency: 'USD', total_amount: '19.9' }, line_items: [{ product_id: 'P1', sku_id: 'S1', sale_price: '9.95' }] }] } });
    const c = new TikTokShopStorefrontConnector(creds, f as unknown as typeof fetch);
    const r = await c.fetchOrders({ storeId: 's' });
    expect(r.status).toBe('supported');
    if (r.status === 'supported') {
      expect(r.data[0].externalOrderId).toBe('O1');
      expect(r.data[0].items[0].externalSku).toBe('P1:S1');
      expect(r.data[0].items[0].quantity).toBe(1);
    }
    const bad = new TikTokShopStorefrontConnector(creds, okJson({ code: 105001, message: 'token expired' }) as unknown as typeof fetch);
    const r2 = await bad.testConnection();
    expect(r2.status === 'failed' && r2.code).toBe('UNAUTHORIZED');
  });

  it('库存/价格要求 productId:skuId，格式错误 INVALID_REQUEST', async () => {
    const c = new TikTokShopStorefrontConnector(creds, okJson({ code: 0, data: {} }) as unknown as typeof fetch);
    const r = await c.updateInventory({ storeId: 's', externalSku: 'bad-format', quantity: 5 });
    expect(r.status === 'failed' && r.code).toBe('INVALID_REQUEST');
    const ok = await c.updatePrice({ storeId: 's', externalSku: 'P1:S1', price: '12.5' });
    expect(ok.status).toBe('supported');
  });

  it('发货：先取包裹再 ship；无包裹 INVALID_REQUEST', async () => {
    const f = vi.fn()
      .mockImplementationOnce(async () => ({ ok: true, status: 200, json: async () => ({ code: 0, data: { packages: [{ id: 'PKG1' }] } }) }))
      .mockImplementationOnce(async () => ({ ok: true, status: 200, json: async () => ({ code: 0, data: {} }) }));
    const c = new TikTokShopStorefrontConnector(creds, f as unknown as typeof fetch);
    const r = await c.pushShipment({ storeId: 's', externalOrderId: 'O1', carrier: 'SF', trackingNumber: 'SF123' });
    expect(r.status).toBe('supported');
    expect(String(f.mock.calls[1][0])).toContain('/fulfillment/202309/packages/PKG1/ship');
    const empty = new TikTokShopStorefrontConnector(creds, okJson({ code: 0, data: { packages: [] } }) as unknown as typeof fetch);
    const r2 = await empty.pushShipment({ storeId: 's', externalOrderId: 'O1', carrier: 'SF', trackingNumber: 'SF123' });
    expect(r2.status === 'failed' && r2.code).toBe('INVALID_REQUEST');
  });
});

describe('淘宝 TOP 连接器', () => {
  const creds = { appKey: 'ak', appSecret: 'as', sessionKey: 'sk' };

  it('无凭据失败关闭；有凭据 md5 签名确定性', async () => {
    const c0 = new TaobaoStorefrontConnector({});
    expect((await c0.testConnection()).status === 'failed').toBe(true);
    const f = okJson({ time_get_response: { time: '2026-12-03 12:00:00' } });
    const c = new TaobaoStorefrontConnector(creds, f as unknown as typeof fetch);
    const r = await c.testConnection();
    expect(r.status).toBe('supported');
    const body = new URLSearchParams(String(f.mock.calls[0][1].body));
    const params: Record<string, string> = {};
    body.forEach((v, k) => { if (k !== 'sign') params[k] = v; });
    const joined = Object.keys(params).sort().map((k) => `${k}${params[k]}`).join('');
    const expectSign = createHash('md5').update(`as${joined}as`, 'utf8').digest('hex').toUpperCase();
    expect(body.get('sign')).toBe(expectSign);
    expect(body.get('method')).toBe('taobao.time.get');
    expect(body.get('session')).toBe('sk');
  });

  it('订单映射 + session 失效归一 UNAUTHORIZED + 限流归一', async () => {
    const f = okJson({ trades_sold_get_response: { trades: { trade: [{ tid: 'T1', status: 'WAIT_SELLER_SEND_GOODS', payment: '88.00', created: '2026-12-03 10:00:00', orders: { order: [{ outer_sku_id: 'SKU9', num: 3, price: '29.33' }] } }] } } });
    const c = new TaobaoStorefrontConnector(creds, f as unknown as typeof fetch);
    const r = await c.fetchOrders({ storeId: 's' });
    expect(r.status).toBe('supported');
    if (r.status === 'supported') { expect(r.data[0].externalOrderId).toBe('T1'); expect(r.data[0].items[0].externalSku).toBe('SKU9'); expect(r.data[0].currency).toBe('CNY'); }
    const expired = new TaobaoStorefrontConnector(creds, okJson({ error_response: { code: 27, sub_code: 'invalid-sessionkey', sub_msg: 'session 过期' } }) as unknown as typeof fetch);
    const r2 = await expired.fetchOrders({ storeId: 's' });
    expect(r2.status === 'failed' && r2.code).toBe('UNAUTHORIZED');
    const limited = new TaobaoStorefrontConnector(creds, okJson({ error_response: { code: 7, msg: 'App Call Limited' } }) as unknown as typeof fetch);
    const r3 = await limited.fetchOrders({ storeId: 's' });
    expect(r3.status === 'failed' && r3.code).toBe('RATE_LIMITED');
  });

  it('发货/库存/价格调用正确 TOP 方法', async () => {
    const f = okJson({ logistics_online_send_response: { shipping: { is_success: true } } });
    const c = new TaobaoStorefrontConnector(creds, f as unknown as typeof fetch);
    expect((await c.pushShipment({ storeId: 's', externalOrderId: 'T1', carrier: 'SF', trackingNumber: 'SF1' })).status).toBe('supported');
    expect(new URLSearchParams(String(f.mock.calls[0][1].body)).get('method')).toBe('taobao.logistics.online.send');
    await c.updateInventory({ storeId: 's', externalSku: 'SKU9', quantity: 7 });
    expect(new URLSearchParams(String(f.mock.calls[1][1].body)).get('method')).toBe('taobao.item.quantity.update');
    await c.updatePrice({ storeId: 's', externalSku: 'SKU9', price: '31.5' });
    expect(new URLSearchParams(String(f.mock.calls[2][1].body)).get('method')).toBe('taobao.item.update');
  });
});

describe('拼多多连接器', () => {
  const creds = { clientId: 'cid', clientSecret: 'cs', accessToken: 'tk' };

  it('无凭据失败关闭；有凭据签名与订单映射', async () => {
    const c0 = new PddStorefrontConnector({});
    const r0 = await c0.fetchOrders({ storeId: 's' });
    expect(r0.status === 'failed' && r0.code).toBe('UNAUTHORIZED');
    const f = okJson({ order_list_get_response: { order_list: [{ order_sn: 'PD1', order_status: 1, goods_amount: '55.00', created_time: 1764700000, item_list: [{ outer_id: 'S1', goods_count: 2, goods_price: '27.5' }] }] } });
    const c = new PddStorefrontConnector(creds, f as unknown as typeof fetch);
    const r = await c.fetchOrders({ storeId: 's' });
    expect(r.status).toBe('supported');
    if (r.status === 'supported') { expect(r.data[0].externalOrderId).toBe('PD1'); expect(r.data[0].items[0].externalSku).toBe('S1'); }
    const body = new URLSearchParams(String(f.mock.calls[0][1].body));
    const params: Record<string, string> = {};
    body.forEach((v, k) => { if (k !== 'sign') params[k] = v; });
    const joined = Object.keys(params).sort().map((k) => `${k}${params[k]}`).join('');
    expect(body.get('sign')).toBe(createHash('md5').update(`cs${joined}cs`, 'utf8').digest('hex').toUpperCase());
  });

  it('token 失效/限流归一 + HTTP 429 归一', async () => {
    const expired = new PddStorefrontConnector(creds, okJson({ error_response: { error_code: 10019, error_msg: 'token 过期' } }) as unknown as typeof fetch);
    const r = await expired.testConnection();
    expect(r.status === 'failed' && r.code).toBe('UNAUTHORIZED');
    const http = new PddStorefrontConnector(creds, httpErr(429) as unknown as typeof fetch);
    const r2 = await http.fetchOrders({ storeId: 's' });
    expect(r2.status === 'failed' && r2.code).toBe('RATE_LIMITED');
  });

  it('发货/库存/价格方法名正确', async () => {
    const f = okJson({ ok: true });
    const c = new PddStorefrontConnector(creds, f as unknown as typeof fetch);
    await c.pushShipment({ storeId: 's', externalOrderId: 'PD1', carrier: 'SF', trackingNumber: 'SF9' });
    expect(new URLSearchParams(String(f.mock.calls[0][1].body)).get('type')).toBe('pdd.logistics.online.send');
    await c.updateInventory({ storeId: 's', externalSku: 'S1', quantity: 4 });
    expect(new URLSearchParams(String(f.mock.calls[1][1].body)).get('type')).toBe('pdd.goods.sku.quantity.update');
    await c.updatePrice({ storeId: 's', externalSku: 'S1', price: '30' });
    expect(new URLSearchParams(String(f.mock.calls[2][1].body)).get('type')).toBe('pdd.goods.sku.price.update');
  });
});

describe('Shopify 库存回写与订单查询串', () => {
  const creds = { shopDomain: 'x.myshopify.com', accessToken: 't' };

  it('无 locationId 如实 requires_manual', async () => {
    const c = new ShopifyStorefrontConnector(creds, okJson({}) as unknown as typeof fetch);
    const r = await c.updateInventory({ storeId: 's', externalSku: '123', quantity: 5 });
    expect(r.status).toBe('requires_manual');
  });

  it('有 locationId：variant→inventory_item_id→inventory_levels/set', async () => {
    const f = vi.fn()
      .mockImplementationOnce(async () => ({ ok: true, status: 200, json: async () => ({ variant: { id: 123, inventory_item_id: 456 } }) }))
      .mockImplementationOnce(async () => ({ ok: true, status: 200, json: async () => ({ inventory_level: { available: 5 } }) }));
    const c = new ShopifyStorefrontConnector({ ...creds, locationId: '789' }, f as unknown as typeof fetch);
    const r = await c.updateInventory({ storeId: 's', externalSku: '123', quantity: 5 });
    expect(r.status).toBe('supported');
    expect(String(f.mock.calls[0][0])).toContain('/variants/123.json');
    expect(String(f.mock.calls[1][0])).toContain('/inventory_levels/set.json');
    expect(JSON.parse(String(f.mock.calls[1][1].body))).toEqual({ location_id: 789, inventory_item_id: 456, available: 5 });
  });

  it('订单查询串合法：无 since 时 ?status=any，有 since 时含 updated_at_min', async () => {
    const f = okJson({ orders: [] });
    const c = new ShopifyStorefrontConnector(creds, f as unknown as typeof fetch);
    await c.fetchOrders({ storeId: 's' });
    expect(String(f.mock.calls[0][0])).toContain('orders.json?status=any');
    await c.fetchOrders({ storeId: 's', since: '2026-12-01T00:00:00Z' });
    const url = new URL(String(f.mock.calls[1][0]));
    expect(url.searchParams.get('status')).toBe('any');
    expect(url.searchParams.get('updated_at_min')).toBe('2026-12-01T00:00:00Z');
  });
});
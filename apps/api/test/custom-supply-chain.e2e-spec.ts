// SupplyBridge (c) 2026 www.djkz.top | 开发者: 微信 XTZDDJ / QQ 248197309 / admin@djkz.top
// 自定义供应链渠道连接器契约测试（stub fetch，不打真实网络）+ 路由器默认回退 Mock。
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

vi.hoisted(() => {
  process.env.OAUTH_CREDENTIALS_KEY = Buffer.from('0123456789abcdef0123456789abcdef').toString('base64');
});

import { PrismaClient } from '@prisma/client';
import { randomBytes } from 'node:crypto';
import { CustomSupplyChainConnector } from '../src/connectors/custom-supply-chain.connector';
import { SupplierConnectorRouter } from '../src/connectors/supplier-connector.router';
import { encryptCredential } from '../src/common/credential-crypto';

const suffix = `${Date.now()}-${randomBytes(2).toString('hex')}`;
const BASE = 'https://supply.example.com';

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
}

/** 按标准契约实现的假供应链网站。 */
function stubFetch(routes: Record<string, (url: string, init?: RequestInit) => Response>): typeof fetch {
  return (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    const path = url.replace(BASE, '');
    for (const [pattern, handler] of Object.entries(routes)) {
      if (path === pattern || path.startsWith(`${pattern}?`)) return handler(url, init);
    }
    return jsonResponse({ error: 'not found' }, 404);
  }) as typeof fetch;
}

const OK_ROUTES = {
  '/api/v1/ping': () => jsonResponse({ ok: true }),
  '/api/v1/products': () => jsonResponse({ items: [{ productId: 'P1', title: '测试商品', costPrice: '12.50', currency: 'CNY', minOrderQty: 2, quantity: 100 }] }),
  '/api/v1/products/P1': () => jsonResponse({ productId: 'P1', title: '测试商品', costPrice: '12.50', currency: 'CNY' }),
  '/api/v1/products/P1/inventory': () => jsonResponse({ quantity: 88 }),
  '/api/v1/orders': (_url: string, init?: RequestInit) => {
    const key = (init?.headers as Record<string, string>)?.['Idempotency-Key'];
    return jsonResponse({ orderNumber: `SUP-${key}`, status: 'RECEIVED', createdAt: new Date().toISOString() });
  },
  '/api/v1/orders/by-key/KEY1': () => jsonResponse({ orderNumber: 'SUP-KEY1', status: 'ACCEPTED', createdAt: new Date().toISOString() }),
  '/api/v1/orders/by-key/KEY1/cancel': () => jsonResponse({ ok: true }),
  '/api/v1/orders/by-key/KEY1/shipment': () => jsonResponse({ carrier: '顺丰', trackingNumber: 'SF123', status: 'SHIPPED', shippedAt: new Date().toISOString() }),
};

describe('自定义供应链连接器契约', () => {
  const connector = new CustomSupplyChainConnector({ baseUrl: `${BASE}/`, token: 'tok' }, stubFetch(OK_ROUTES));

  it('非法地址直接拒绝', () => {
    expect(() => new CustomSupplyChainConnector({ baseUrl: 'ftp://x' })).toThrow();
  });
  it('testConnection + Bearer 鉴权头', async () => {
    let auth = '';
    const c = new CustomSupplyChainConnector({ baseUrl: BASE, token: 'tok-abc' }, (async (_u: RequestInfo | URL, init?: RequestInit) => {
      auth = (init?.headers as Record<string, string>)?.Authorization ?? '';
      return jsonResponse({ ok: true });
    }) as typeof fetch);
    const r = await c.testConnection();
    expect(r.status).toBe('supported');
    expect(auth).toBe('Bearer tok-abc');
  });
  it('建单幂等头 + 状态归一', async () => {
    const r = await connector.createPurchaseOrder({
      idempotencyKey: 'KEY1', tenantId: 't', purchaseOrderId: 'po', supplierId: 's', currency: 'CNY',
      items: [{ supplierProductId: 'P1', title: '测试商品', quantity: 2, costPrice: '12.50' }],
    });
    expect(r.status).toBe('supported');
    if (r.status === 'supported') {
      expect(r.data.supplierOrderNumber).toBe('SUP-KEY1');
      expect(r.data.status).toBe('RECEIVED');
    }
  });
  it('查单 / 存在性 / 库存 / 取消 / 物流', async () => {
    const st = await connector.getPurchaseOrderStatus('KEY1');
    expect(st.status === 'supported' && st.data.status).toBe('ACCEPTED');
    const ex = await connector.purchaseOrderExists('KEY1');
    expect(ex.status === 'supported' && ex.data.exists).toBe(true);
    const missing = await connector.purchaseOrderExists('NOPE');
    expect(missing.status === 'supported' && missing.data.exists).toBe(false);
    const inv = await connector.queryInventory('P1');
    expect(inv.status === 'supported' && inv.data.quantity).toBe(88);
    const cancel = await connector.cancelPurchaseOrder({ idempotencyKey: 'KEY1', reason: '不想要了' });
    expect(cancel.status).toBe('supported');
    const ship = await connector.fetchShipment({ idempotencyKey: 'KEY1' });
    expect(ship.status === 'supported' && ship.data.trackingNumber).toBe('SF123');
  });
  it('商品目录拉取', async () => {
    const r = await connector.listProducts({ pageSize: 50 });
    expect(r.items.length).toBe(1);
    expect(r.items[0].supplierProductId).toBe('P1');
    expect(r.items[0].costPrice).toBe('12.50');
  });
  it('错误归一：401→UNAUTHORIZED，429→RATE_LIMITED，坏JSON→UNREADABLE，超时→TIMEOUT', async () => {
    const unauth = new CustomSupplyChainConnector({ baseUrl: BASE }, (async () => jsonResponse({}, 401)) as typeof fetch);
    const r1 = await unauth.testConnection();
    expect(r1.status === 'failed' && r1.code).toBe('UNAUTHORIZED');
    const limited = new CustomSupplyChainConnector({ baseUrl: BASE }, (async () => jsonResponse({}, 429)) as typeof fetch);
    const r2 = await limited.testConnection();
    expect(r2.status === 'failed' && r2.code).toBe('RATE_LIMITED');
    const bad = new CustomSupplyChainConnector({ baseUrl: BASE }, (async () => new Response('<html>', { status: 200 })) as typeof fetch);
    const r3 = await bad.testConnection();
    expect(r3.status === 'failed' && r3.code).toBe('UNREADABLE');
    const slow = new CustomSupplyChainConnector({ baseUrl: BASE, timeoutMs: 30 }, (async (_u: RequestInfo | URL, init?: RequestInit) => {
      await new Promise((resolve, reject) => {
        const t = setTimeout(resolve, 500);
        init?.signal?.addEventListener('abort', () => { clearTimeout(t); const e = new Error('aborted'); e.name = 'AbortError'; reject(e); });
      });
      return jsonResponse({ ok: true });
    }) as typeof fetch);
    const r4 = await slow.testConnection();
    expect(r4.status === 'failed' && r4.code).toBe('TIMEOUT');
  });
  it('非法状态/字段 → UNREADABLE，不伪造成功', async () => {
    const bad = new CustomSupplyChainConnector({ baseUrl: BASE }, (async () => jsonResponse({ orderNumber: 'X', status: 'WHATEVER' })) as typeof fetch);
    const r = await bad.getPurchaseOrderStatus('KEY1');
    expect(r.status === 'failed' && r.code).toBe('UNREADABLE');
  });
});

describe('渠道路由器', () => {
  const prisma = new PrismaClient();
  const ids: Record<string, string> = {};
  const mockStub = {
    describeCapabilities: () => ({ authorize: { status: 'supported' } }),
    testConnection: async () => ({ status: 'supported', data: { checkedAt: 'mock' } }),
    createPurchaseOrder: async () => ({ status: 'supported', data: { supplierOrderNumber: 'MOCK-1', status: 'RECEIVED', createdAt: 'now' } }),
    getPurchaseOrderStatus: async () => ({ status: 'supported', data: { supplierOrderNumber: 'MOCK-1', status: 'RECEIVED', createdAt: 'now' } }),
    purchaseOrderExists: async () => ({ status: 'supported', data: { exists: true, checkedAt: 'now' } }),
    queryInventory: async (id: string) => ({ status: 'supported', data: { supplierProductId: id, quantity: 1, observedAt: 'now' } }),
    supportsCancel: async () => true,
    cancelPurchaseOrder: async () => ({ status: 'supported', data: undefined }),
    fetchShipment: async () => ({ status: 'supported', data: { carrier: 'M', trackingNumber: 'M1', status: 'SHIPPED' } }),
  };
  const router = new SupplierConnectorRouter(mockStub as never, prisma as never);

  beforeAll(async () => {
    const tenant = await prisma.tenant.create({ data: { name: `路由租户${suffix}`, status: 'ACTIVE' } });
    ids.tenantId = tenant.id;
    const mockSupplier = await prisma.supplier.create({ data: { tenantId: tenant.id, code: 'MOCK-S', name: '演示供应商', channelType: 'MOCK' } });
    ids.mockSupplierId = mockSupplier.id;
    const customSupplier = await prisma.supplier.create({ data: { tenantId: tenant.id, code: 'CUSTOM', name: '自定义渠道', channelType: 'CUSTOM' } });
    ids.customSupplierId = customSupplier.id;
    await prisma.customChannelConfig.create({
      data: { tenantId: tenant.id, name: '自定义渠道', baseUrl: BASE, tokenEnc: encryptCredential('tok'), enabled: true },
    });
    const product = await prisma.supplierProduct.create({
      data: { tenantId: tenant.id, supplierId: customSupplier.id, externalProductId: 'P1', title: '测试商品', costPrice: 12.5 },
    });
    ids.productId = product.id;
  });
  afterAll(async () => {
    await prisma.tenant.deleteMany({ where: { id: ids.tenantId } });
    await prisma.$disconnect();
  });

  it('未知供应商/非UUID键 → 默认 Mock（保旧链路）', async () => {
    const r = await router.createPurchaseOrder({
      idempotencyKey: 'not-a-uuid', tenantId: ids.tenantId, purchaseOrderId: 'po', supplierId: 'unknown', currency: 'CNY',
      items: [{ supplierProductId: 'x', title: 't', quantity: 1, costPrice: '1' }],
    });
    expect(r.status === 'supported' && r.data.supplierOrderNumber).toBe('MOCK-1');
    const st = await router.getPurchaseOrderStatus('not-a-uuid');
    expect(st.status === 'supported' && st.data.supplierOrderNumber).toBe('MOCK-1');
  });
  it('MOCK 供应商 → Mock 连接器', async () => {
    const r = await router.testConnection({ tenantId: ids.tenantId, supplierId: ids.mockSupplierId });
    expect(r.status === 'supported' && r.data.checkedAt).toBe('mock');
  });
  it('CUSTOM 供应商 → 自定义连接器，内部商品ID映射为外部ID', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(stubFetch(OK_ROUTES));
    try {
      const r = await router.createPurchaseOrder({
        idempotencyKey: 'KEY1', tenantId: ids.tenantId, purchaseOrderId: 'po', supplierId: ids.customSupplierId, currency: 'CNY',
        items: [{ supplierProductId: ids.productId, title: '测试商品', quantity: 2, costPrice: '12.50' }],
      });
      expect(r.status).toBe('supported');
      const call = fetchSpy.mock.calls.find((c) => String(c[0]).endsWith('/api/v1/orders'));
      expect(call).toBeTruthy();
      const body = JSON.parse(String((call![1] as RequestInit).body));
      expect(body.items[0].productId).toBe('P1');
      const inv = await router.queryInventory(ids.productId);
      expect(inv.status === 'supported' && inv.data.quantity).toBe(88);
      // 回写内部 ID
      expect(inv.status === 'supported' && inv.data.supplierProductId).toBe(ids.productId);
    } finally {
      fetchSpy.mockRestore();
    }
  });
  it('渠道停用 → 回退 Mock', async () => {
    await prisma.customChannelConfig.update({ where: { tenantId: ids.tenantId }, data: { enabled: false } });
    const r = await router.testConnection({ tenantId: ids.tenantId, supplierId: ids.customSupplierId });
    expect(r.status === 'supported' && r.data.checkedAt).toBe('mock');
    await prisma.customChannelConfig.update({ where: { tenantId: ids.tenantId }, data: { enabled: true } });
  });
});
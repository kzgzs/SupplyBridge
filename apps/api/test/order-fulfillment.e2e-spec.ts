// SupplyBridge (c) 2026 www.djkz.top | 开发者: 微信 XTZDDJ / QQ 248197309 / admin@djkz.top
import { INestApplication, ValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { Prisma, PrismaClient, TenantRole } from '@prisma/client';
import { createHash, createHmac, randomBytes, randomUUID, scryptSync } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import supertest from 'supertest';
import { AppModule } from '../src/app.module';
import { MockSupplierConnector } from '../src/connectors/mock-supplier.connector';
import { ORDER_WEBHOOK_PROTOCOL_VERSION, buildOrderWebhookCanonical, hashOrderWebhookRawBody, signOrderWebhookCanonical } from '../src/webhooks/webhook-protocol';

// 静态字段在类加载时捕获环境变量，必须先于 import 注入（vi.hoisted）。
vi.hoisted(() => {
  process.env.OUTBOX_BACKOFF_MS = '300';
  process.env.PURCHASE_NOT_FOUND_RECHECK_DELAY_MS = '300';
});
const prisma = new PrismaClient();
const D = (v: string) => new Prisma.Decimal(v);
const suffix = `${Date.now()}-${randomBytes(2).toString('hex')}`;

function passwordHash(password: string): string {
  const salt = randomBytes(8).toString('hex');
  return `scrypt$${salt}$${scryptSync(password, salt, 64).toString('hex')}`;
}

// 第49阶段起订单 Webhook 升级为 v2 八段 canonical 协议；此处按当前架构生成合法签名头。
function orderHeaders(tenantId: string, storeId: string, body: unknown, secret: string, opts: { apiKey?: string } = {}): Record<string, string> {
  const raw = Buffer.from(JSON.stringify(body));
  const timestamp = String(Math.floor(Date.now() / 1000));
  const nonce = randomUUID();
  const path = `/api/v1/webhooks/${tenantId}/${storeId}/orders`;
  const canonical = buildOrderWebhookCanonical({ version: ORDER_WEBHOOK_PROTOCOL_VERSION, method: 'POST', path, tenantId, storeId, timestamp, nonce, bodyHash: hashOrderWebhookRawBody(raw) });
  const headers: Record<string, string> = {
    'x-supplybridge-protocol': ORDER_WEBHOOK_PROTOCOL_VERSION,
    'x-supplybridge-timestamp': timestamp,
    'x-supplybridge-nonce': nonce,
    'x-supplybridge-signature': signOrderWebhookCanonical(secret, canonical),
  };
  if (opts.apiKey) headers['x-supplybridge-api-key'] = opts.apiKey;
  return headers;
}

async function waitFor(description: string, fn: () => Promise<boolean>, timeoutMs = 8000) {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    if (await fn()) return;
    await new Promise((r) => setTimeout(r, 150));
  }
  throw new Error(`等待超时：${description}`);
}

describe('第2/3阶段 认证、跨租户权限、订单采购发货闭环', () => {
  let app: INestApplication;
  let request: ReturnType<typeof supertest>;
  let mockConnector: MockSupplierConnector;
  const ids: Record<string, string> = {};
  let merchantToken = '';
  let supplierTokenA1 = '';
  let supplierTokenB = '';
  let merchantTokenB = '';
  const merchantEmail = `merchant-${suffix}@demo.test`;
  const supplierA1Email = `supplier-a1-${suffix}@demo.test`;
  const supplierBEmail = `supplier-b-${suffix}@demo.test`;
  const merchantBEmail = `merchant-b-${suffix}@demo.test`;

  async function makeUser(email: string, name: string) {
    return prisma.user.create({
      data: { email, name, status: 'ACTIVE', passwordHash: passwordHash('Pass123456') },
    });
  }

  async function makeMembership(tenantId: string, userId: string, role: TenantRole, supplierId?: string) {
    return prisma.tenantMember.create({
      data: { tenantId, userId, role, status: 'ACTIVE', supplierId: supplierId ?? null },
    });
  }

  async function makeSkuChain(prefix: string, tenantId: string, storeId: string, supplierId: string, skuName: string, cost: string, stock: number) {
    const supplierProduct = await prisma.supplierProduct.create({
      data: {
        tenantId,
        supplierId,
        externalProductId: `${prefix}-sp-${skuName}`,
        title: `${prefix} 供货 ${skuName}`,
        costPrice: D(cost),
        currency: 'CNY',
      },
    });
    const product = await prisma.product.create({
      data: {
        tenantId,
        storeId,
        externalId: `${prefix}-p-${skuName}`,
        title: `${prefix} 商品 ${skuName}`,
        skus: { create: { tenantId, externalSku: `${prefix}-${skuName}` } },
      },
      include: { skus: true },
    });
    await prisma.productMapping.create({
      data: { tenantId, skuId: product.skus[0].id, supplierProductId: supplierProduct.id, priority: 100 },
    });
    await prisma.inventorySnapshot.create({
      data: {
        tenantId,
        supplierProductId: supplierProduct.id,
        quantity: stock,
        trustStatus: stock > 0 ? 'TRUSTED' : 'UNKNOWN',
        source: 'mock',
        observedAt: new Date(),
      },
    });
    return { product, supplierProduct };
  }

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication({ rawBody: true });
    app.setGlobalPrefix('/api/v1');
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, transform: true }));
    await app.init();
    request = supertest(app.getHttpServer());
    mockConnector = app.get(MockSupplierConnector);

    // 第九十三阶段：注册默认关闭时登录需图形验证码；本套件测业务闭环，固定为开放注册形态
    await prisma.platformSetting.deleteMany({});
    await prisma.platformSetting.create({ data: { registrationEnabled: true } });

    const tenantA = await prisma.tenant.create({ data: { name: `E2E租户A-${suffix}`, status: 'ACTIVE' } });
    const tenantB = await prisma.tenant.create({ data: { name: `E2E租户B-${suffix}`, status: 'ACTIVE' } });
    ids.tenantA = tenantA.id; ids.tenantB = tenantB.id;
    const storeA = await prisma.store.create({
      data: { tenantId: tenantA.id, platform: 'WOOCOMMERCE', externalId: `storeA-${suffix}`, name: 'A商城', webhookSecret: 'secret-a' },
    });
    const storeB = await prisma.store.create({
      data: { tenantId: tenantB.id, platform: 'WOOCOMMERCE', externalId: `storeB-${suffix}`, name: 'B商城', webhookSecret: 'secret-b' },
    });
    ids.storeA = storeA.id; ids.storeB = storeB.id;
    const supplierA1 = await prisma.supplier.create({ data: { tenantId: tenantA.id, code: `A1-${suffix}`, name: 'A供应商1' } });
    const supplierA2 = await prisma.supplier.create({ data: { tenantId: tenantA.id, code: `A2-${suffix}`, name: 'A供应商2' } });
    const supplierB1 = await prisma.supplier.create({ data: { tenantId: tenantB.id, code: `B1-${suffix}`, name: 'B供应商1' } });
    ids.supplierA1 = supplierA1.id; ids.supplierA2 = supplierA2.id; ids.supplierB1 = supplierB1.id;

    await makeSkuChain(`A1-${suffix}`, tenantA.id, storeA.id, supplierA1.id, 'RED', '35.0000', 20);
    await makeSkuChain(`A2-${suffix}`, tenantA.id, storeA.id, supplierA2.id, 'BLUE', '36.5000', 20);
    await makeSkuChain(`B-${suffix}`, tenantB.id, storeB.id, supplierB1.id, 'OUT', '40.0000', 0);

    const merchant = await makeUser(merchantEmail, '商家管理员');
    const supplierUserA1 = await makeUser(supplierA1Email, '供应商A1用户');
    const supplierUserB = await makeUser(supplierBEmail, '供应商B用户');
    const merchantB = await makeUser(merchantBEmail, '商家B管理员');
    await makeMembership(tenantA.id, merchant.id, 'MERCHANT_ADMIN');
    await makeMembership(tenantA.id, supplierUserA1.id, 'SUPPLIER_USER', supplierA1.id);
    await makeMembership(tenantB.id, supplierUserB.id, 'SUPPLIER_USER', supplierB1.id);
    await makeMembership(tenantB.id, merchantB.id, 'MERCHANT_ADMIN');

    const login = async (email: string) => {
      const res = await request.post('/api/v1/auth/login').send({ email, password: 'Pass123456' }).expect(201);
      return res.body.accessToken as string;
    };
    merchantToken = await login(merchantEmail);
    supplierTokenA1 = await login(supplierA1Email);
    supplierTokenB = await login(supplierBEmail);
    merchantTokenB = await login(merchantBEmail);
  }, 30000);

  afterAll(async () => {
    await app?.close();
    await prisma.tenant.deleteMany({ where: { name: { contains: suffix } } });
    await prisma.user.deleteMany({ where: { email: { contains: suffix } } });
    await prisma.platformSetting.deleteMany({});
    await prisma.$disconnect();
  });

  it('未登录不能访问业务 API', async () => {
    await request.get('/api/v1/orders').expect(401);
  });

  it('跨租户不能读取对方订单，供应商不能访问未分配采购单', async () => {
    const orderB = await prisma.order.create({
      data: { tenantId: ids.tenantB, storeId: ids.storeB, externalOrderId: `pre-b-${suffix}`, status: 'PAID' },
    });
    await request.get(`/api/v1/orders/${orderB.id}`).set('Authorization', `Bearer ${merchantToken}`).expect(404);

    const preOrderA = await prisma.order.create({
      data: { tenantId: ids.tenantA, storeId: ids.storeA, externalOrderId: `pre-a-${suffix}`, status: 'PAID' },
    });
    const poA2 = await prisma.purchaseOrder.create({
      data: { tenantId: ids.tenantA, orderId: preOrderA.id, status: 'PENDING_ACCEPTANCE', supplierId: ids.supplierA2, totalCost: D('1'), frozenAt: new Date() },
    });
    await request.get(`/api/v1/purchase-orders/${poA2.id}`).set('Authorization', `Bearer ${supplierTokenA1}`).expect(403);
  });

  it('登录连续失败会触发限流，刷新令牌轮换且旧刷新令牌失效', async () => {
    const rateEmail = `rate-${suffix}@demo.test`;
    const rateUser = await makeUser(rateEmail, '限流用户');
    await makeMembership(ids.tenantA, rateUser.id, 'MERCHANT_STAFF');

    for (let i = 0; i < 5; i += 1) {
      await request.post('/api/v1/auth/login').send({ email: rateEmail, password: 'WrongPassword' }).expect(401);
    }
    await request.post('/api/v1/auth/login').send({ email: rateEmail, password: 'Pass123456' }).expect(403);

    const refreshLogin = await request
      .post('/api/v1/auth/login')
      .send({ email: merchantEmail, password: 'Pass123456' })
      .expect(201);
    const refreshed = await request
      .post('/api/v1/auth/refresh')
      .send({ refreshToken: refreshLogin.body.refreshToken })
      .expect(201);
    expect(refreshed.body.accessToken).toBeTruthy();
    await request
      .post('/api/v1/auth/refresh')
      .send({ refreshToken: refreshLogin.body.refreshToken })
      .expect(401);
  });

  it('Webhook 必须验签', async () => {
    const body = {
      eventId: `bad-${suffix}`, topic: 'order.created', externalOrderId: `bad-${suffix}`, status: 'PAID',
      items: [{ sku: 'x', title: 'x', quantity: 1, salePrice: 10 }],
    };
    await request
      .post(`/api/v1/webhooks/${ids.tenantA}/${ids.storeA}/orders`)
      .set(orderHeaders(ids.tenantA, ids.storeA, body, 'wrong'))
      .send(body)
      .expect(401);
  });

  it('重复事件幂等、拆单、模拟供应商超时查询、接单、物流、收货形成闭环', async () => {
    const externalOrderId = `order-a-${suffix}`;
    const eventId = `event-a-${suffix}`;
    const body = {
      eventId,
      topic: 'order.created',
      externalOrderId,
      orderNumber: externalOrderId,
      status: 'PAID',
      currency: 'CNY',
      items: [
        { sku: `A1-${suffix}-RED`, title: '红色T恤', quantity: 2, salePrice: 59.9 },
        { sku: `A2-${suffix}-BLUE`, title: '蓝色T恤', quantity: 1, salePrice: 59.9 },
      ],
    };

    const first = await request
      .post(`/api/v1/webhooks/${ids.tenantA}/${ids.storeA}/orders`)
      .set(orderHeaders(ids.tenantA, ids.storeA, body, 'secret-a'))
      .send(body)
      .expect(201);
    expect(first.body.duplicate).toBe(false);
    expect(first.body.result.purchaseOrders).toHaveLength(2);
    expect(first.body.result.status).toBe('PROCESSING');
    const poA1Id = first.body.result.purchaseOrders.find((p: any) => p.supplierId === ids.supplierA1).id;
    const poA2Id = first.body.result.purchaseOrders.find((p: any) => p.supplierId === ids.supplierA2).id;

    // 在后台任务发送前模拟一次供应商超时；之后 worker 必须重查而不是把采购单置失败。
    await mockConnector.armTimeoutOnce(poA1Id);
    const poA1AfterTimeout = async () => {
      const po = await prisma.purchaseOrder.findUniqueOrThrow({ where: { id: poA1Id }, include: { supplier: true } });
      return po;
    };
    const po = await poA1AfterTimeout();
    expect(po.status).toBe('PENDING_ACCEPTANCE');

    await waitFor('两个模拟供应商订单均创建', async () => {
      const pos = await prisma.purchaseOrder.findMany({
        where: { id: { in: [poA1Id, poA2Id] } },
      });
      return pos.every((p) => Boolean(p.supplierOrderNumber));
    }, 12000);

    const duplicate = await request
      .post(`/api/v1/webhooks/${ids.tenantA}/${ids.storeA}/orders`)
      .set(orderHeaders(ids.tenantA, ids.storeA, body, 'secret-a'))
      .send(body)
      .expect(201);
    expect(duplicate.body.duplicate).toBe(true);
    const orderCount = await prisma.order.count({ where: { externalOrderId } });
    expect(orderCount).toBe(1);

    await request.post(`/api/v1/purchase-orders/${poA1Id}/accept`).set('Authorization', `Bearer ${supplierTokenA1}`).expect(201);
    await request
      .post(`/api/v1/purchase-orders/${poA1Id}/shipments`)
      .set('Authorization', `Bearer ${supplierTokenA1}`)
      .send({ carrier: '顺丰速运', trackingNumber: `SF-${suffix}` })
      .expect(201);
    let order = await prisma.order.findFirstOrThrow({ where: { externalOrderId }, include: { purchaseOrders: true } });
    expect(order.status).toBe('PARTIALLY_DISPATCHED');

    await request.post(`/api/v1/purchase-orders/${poA1Id}/receive`).set('Authorization', `Bearer ${merchantToken}`).expect(201);
    order = await prisma.order.findFirstOrThrow({ where: { externalOrderId }, include: { purchaseOrders: true } });
    expect(order.purchaseOrders.find((p) => p.id === poA1Id)?.status).toBe('RECEIVED');
  }, 30000);

  it('缺货进入人工审核，人工通过后供应商可接单并发货', async () => {
    const externalOrderId = `order-b-${suffix}`;
    const body = {
      eventId: `event-b-${suffix}`,
      topic: 'order.paid',
      externalOrderId,
      orderNumber: externalOrderId,
      status: 'PAID',
      currency: 'CNY',
      items: [{ sku: `B-${suffix}-OUT`, title: '缺货商品', quantity: 1, salePrice: 80 }],
    };
    const res = await request
      .post(`/api/v1/webhooks/${ids.tenantB}/${ids.storeB}/orders`)
      .set(orderHeaders(ids.tenantB, ids.storeB, body, 'secret-b'))
      .send(body)
      .expect(201);
    const poId = res.body.result.purchaseOrders[0].id;
    const po = await prisma.purchaseOrder.findUniqueOrThrow({ where: { id: poId } });
    expect(po.status).toBe('MANUAL_REVIEW');
    expect(po.statusReason).toContain('库存');

    // 商家不能伪装供应商接单。
    await request.post(`/api/v1/purchase-orders/${poId}/accept`).set('Authorization', `Bearer ${merchantToken}`).expect(403);
    await request.post(`/api/v1/purchase-orders/${poId}/manual-approval`).set('Authorization', `Bearer ${merchantTokenB}`).expect(201);
    await waitFor('人工通过后供应商订单创建', async () => {
      return Boolean((await prisma.purchaseOrder.findUniqueOrThrow({ where: { id: poId } })).supplierOrderNumber);
    });
    await request.post(`/api/v1/purchase-orders/${poId}/accept`).set('Authorization', `Bearer ${supplierTokenB}`).expect(201);
    await request
      .post(`/api/v1/purchase-orders/${poId}/shipments`)
      .set('Authorization', `Bearer ${supplierTokenB}`)
      .send({ carrier: '圆通速递', trackingNumber: `YT-${suffix}` })
      .expect(201);
    const order = await prisma.order.findUniqueOrThrow({ where: { storeId_externalOrderId: { storeId: ids.storeB, externalOrderId } } });
    expect(order.status).toBe('DISPATCHED');
  }, 20000);
});

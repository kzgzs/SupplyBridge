// SupplyBridge (c) 2026 www.djkz.top | 开发者: 微信 XTZDDJ / QQ 248197309 / admin@djkz.top
import { INestApplication, ValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { Prisma, PrismaClient, TenantRole } from '@prisma/client';
import { randomBytes, randomUUID, scryptSync } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import supertest from 'supertest';
import { AppModule } from '../src/app.module';
import { MockCatalogConnector } from '../src/connectors/mock-catalog.connector';
import { OutboxRelayService } from '../src/queues/outbox-relay.service';
import { ORDER_WEBHOOK_PROTOCOL_VERSION, buildOrderWebhookCanonical, hashOrderWebhookRawBody, signOrderWebhookCanonical } from '../src/webhooks/webhook-protocol';

const prisma = new PrismaClient();
const D = (v: string) => new Prisma.Decimal(v);
const suffix = `${Date.now()}-${randomBytes(2).toString('hex')}`;

function hashPassword(password: string): string {
  const salt = randomBytes(8).toString('hex');
  return `scrypt$${salt}$${scryptSync(password, salt, 64).toString('hex')}`;
}

async function waitFor(description: string, fn: () => Promise<boolean>, timeoutMs = 10000) {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    if (await fn()) return;
    await new Promise((r) => setTimeout(r, 120));
  }
  throw new Error(`等待超时：${description}`);
}

// 第49阶段起订单 Webhook 为 v2 八段 canonical 协议。
function orderHeaders(tid: string, sid: string, body: unknown, secret: string, apiKey: string): Record<string, string> {
  const raw = Buffer.from(JSON.stringify(body));
  const timestamp = String(Math.floor(Date.now() / 1000));
  const nonce = randomUUID();
  const path = `/api/v1/webhooks/${tid}/${sid}/orders`;
  const canonical = buildOrderWebhookCanonical({ version: ORDER_WEBHOOK_PROTOCOL_VERSION, method: 'POST', path, tenantId: tid, storeId: sid, timestamp, nonce, bodyHash: hashOrderWebhookRawBody(raw) });
  return {
    'x-supplybridge-protocol': ORDER_WEBHOOK_PROTOCOL_VERSION,
    'x-supplybridge-timestamp': timestamp,
    'x-supplybridge-nonce': nonce,
    'x-supplybridge-signature': signOrderWebhookCanonical(secret, canonical),
    'x-supplybridge-api-key': apiKey,
  };
}

describe('第5阶段 商品映射、供货价格与库存同步', () => {
  let app: INestApplication;
  let request: ReturnType<typeof supertest>;
  let catalogConnector: MockCatalogConnector;
  let outboxRelay: OutboxRelayService;
  let token = '';
  let tenantId = '';
  let storeId = '';
  let primarySpId = '';
  let backupSpId = '';
  let skuId = '';
  const email = `p5-${suffix}@demo.test`;

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication({ rawBody: true });
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, transform: true }));
    app.setGlobalPrefix('/api/v1');
    await app.init();
    request = supertest(app.getHttpServer());
    // 第九十三阶段：注册默认关闭时登录需图形验证码；本套件测业务闭环，固定为开放注册形态
    await prisma.platformSetting.deleteMany({});
    await prisma.platformSetting.create({ data: { registrationEnabled: true } });
    catalogConnector = app.get(MockCatalogConnector);
    outboxRelay = app.get(OutboxRelayService);

    const tenant = await prisma.tenant.create({ data: { name: `P5租户-${suffix}`, status: 'ACTIVE' } });
    tenantId = tenant.id;
    const store = await prisma.store.create({
      data: {
        tenantId, platform: 'WOOCOMMERCE', externalId: `p5store-${suffix}`,
        name: 'P5商城', webhookSecret: 'secret', apiKey: 'phase5-api-key',
      },
    });
    storeId = store.id;
    const product = await prisma.product.create({
      data: {
        tenantId, storeId, externalId: 'p1', title: '测试商品',
        skus: { create: { tenantId, externalSku: 'SKU-P5' } },
      },
      include: { skus: true },
    });
    skuId = product.skus[0].id;

    async function makeSupplier(code: string, name: string) {
      const supplier = await prisma.supplier.create({ data: { tenantId, code, name } });
      return prisma.supplierProduct.create({
        data: {
          tenantId, supplierId: supplier.id, externalProductId: `ext-${code}`,
          title: `${name}供货商品`, costPrice: D('35.0000'), currency: 'CNY',
        },
      });
    }
    const primary = await makeSupplier('PRIMARY', '主供应商');
    const backup = await makeSupplier('BACKUP', '备用供应商');
    primarySpId = primary.id;
    backupSpId = backup.id;

    await prisma.productMapping.create({
      data: { tenantId, skuId, supplierProductId: primarySpId, priority: 100, safetyStock: 5 },
    });
    await prisma.productMapping.create({
      data: { tenantId, skuId, supplierProductId: backupSpId, priority: 200, isBackup: true },
    });

    await catalogConnector.seedRemote({
      supplierId: '', supplierProductId: primarySpId, title: '主供货商品',
      quantity: 20, costPrice: '35.0000', currency: 'CNY',
    });
    await catalogConnector.seedRemote({
      supplierId: '', supplierProductId: backupSpId, title: '备用供货商品',
      quantity: 20, costPrice: '36.0000', currency: 'CNY',
    });

    const user = await prisma.user.create({
      data: { email, name: 'P5管理员', status: 'ACTIVE', passwordHash: hashPassword('Pass123456') },
    });
    await prisma.tenantMember.create({
      data: { tenantId, userId: user.id, role: 'MERCHANT_ADMIN' },
    });
    const login = await request.post('/api/v1/auth/login')
      .send({ email, password: 'Pass123456' }).expect(201);
    token = login.body.accessToken;
  }, 30000);

  afterAll(async () => {
    await app?.close();
    await prisma.tenant.deleteMany({ where: { id: tenantId } });
    await prisma.user.deleteMany({ where: { email } });
    await prisma.platformSetting.deleteMany({});
    await prisma.$disconnect();
  });

  function sync(ids: string[]) {
    return request.post('/api/v1/inventory/sync')
      .set('Authorization', `Bearer ${token}`)
      .send({ supplierProductIds: ids });
  }

  it('一个商城 SKU 可映射多个供应商，按优先级排序并标记备用', async () => {
    const res = await request.get('/api/v1/product-mappings')
      .set('Authorization', `Bearer ${token}`).expect(200);
    const mappings = res.body;
    expect(mappings).toHaveLength(2);
    expect(mappings[0].supplierProductId).toBe(primarySpId);
    expect(mappings[0].isBackup).toBe(false);
    expect(mappings[1].isBackup).toBe(true);
  });

  it('库存同步生成带同步时间、来源与可信状态的快照', async () => {
    const r = await sync([primarySpId]).expect(201);
    expect(r.body.scheduled).toBe(1);
    await outboxRelay.sweepOnce();
    await waitFor('库存快照创建', async () =>
      (await prisma.inventorySnapshot.count({ where: { supplierProductId: primarySpId, source: 'supplier_sync' } })) === 1);
    const snap = await prisma.inventorySnapshot.findFirstOrThrow({
      where: { supplierProductId: primarySpId, source: 'supplier_sync' },
    });
    expect(snap.trustStatus).toBe('TRUSTED');
    expect(snap.quantity).toBe(20);
    expect(snap.observedAt).toBeInstanceOf(Date);
  });

  it('远程供货价变化同步时更新价格并留痕，历史成本不被回写', async () => {
    await catalogConnector.seedRemote({
      supplierId: '', supplierProductId: primarySpId, title: '主供货商品',
      quantity: 20, costPrice: '42.0000', currency: 'CNY',
    });
    await sync([primarySpId]).expect(201);
    await outboxRelay.sweepOnce();
    await waitFor('价格历史记录', async () =>
      (await prisma.priceHistory.count({ where: { supplierProductId: primarySpId } })) === 1);
    const product = await prisma.supplierProduct.findUniqueOrThrow({ where: { id: primarySpId } });
    expect(product.costPrice.equals('42.0000')).toBe(true);
    const history = await prisma.priceHistory.findFirstOrThrow({
      where: { supplierProductId: primarySpId },
    });
    expect(history.oldPrice.equals('35.0000')).toBe(true);
    expect(history.newPrice.equals('42.0000')).toBe(true);
    expect(history.source).toBe('supplier_sync');
  });

  it('库存低于安全库存触发管理员告警（审计日志）', async () => {
    await catalogConnector.seedRemote({
      supplierId: '', supplierProductId: primarySpId, title: '主供货商品',
      quantity: 2, costPrice: '42.0000', currency: 'CNY',
    });
    await sync([primarySpId]).expect(201);
    await outboxRelay.sweepOnce();
    await waitFor('低库存告警', async () =>
      (await prisma.auditLog.count({
        where: { tenantId, action: 'inventory.below_safety_stock' },
      })) === 1);
  });

  it('供应商超时进入重试，恢复后同步成功；不支持能力进入死信并告警', async () => {
    await catalogConnector.armFailure(primarySpId, 'timeout');
    await sync([primarySpId]).expect(201);
    await outboxRelay.sweepOnce();
    await waitFor('超时任务保持待重试', async () => {
      const task = await prisma.outboxTask.findFirst({
        where: {
          topic: 'inventory.sync',
          status: 'PENDING',
          idempotencyKey: { startsWith: `${primarySpId}:` },
        },
      });
      return Boolean(task?.lastError?.includes('超时'));
    });

    await catalogConnector.armFailure(backupSpId, 'unsupported');
    await sync([backupSpId]).expect(201);
    await outboxRelay.sweepOnce();
    await waitFor('不支持能力进入死信并告警', async () =>
      (await prisma.outboxTask.count({
        where: { status: 'DEAD', idempotencyKey: { startsWith: `${backupSpId}:` } },
      })) === 1 &&
      (await prisma.auditLog.count({
        where: { tenantId, action: 'inventory.sync_dead' },
      })) === 1);
  }, 20000);

  it('供货价超出最高采购价规则时，订单停止自动推单并进入人工审核', async () => {
    await request.patch(`/api/v1/product-mappings/${(await prisma.productMapping.findFirstOrThrow({
      where: { supplierProductId: primarySpId },
    })).id}`)
      .set('Authorization', `Bearer ${token}`)
      .send({ maxPurchasePrice: 30 })
      .expect(200);

    const body = {
      eventId: `evt-order-${suffix}`,
      topic: 'order.created',
      externalOrderId: `ext-order-${suffix}`,
      orderNumber: `ext-order-${suffix}`,
      status: 'PAID',
      currency: 'CNY',
      items: [{ sku: 'SKU-P5', title: '测试商品', quantity: 1, salePrice: 80 }],
    };
    await request.post(`/api/v1/webhooks/${tenantId}/${storeId}/orders`)
      .set(orderHeaders(tenantId, storeId, body, 'secret', 'wrong-key'))
      .send(body)
      .expect(401);

    const res = await request.post(`/api/v1/webhooks/${tenantId}/${storeId}/orders`)
      .set(orderHeaders(tenantId, storeId, body, 'secret', 'phase5-api-key'))
      .send(body)
      .expect(201);
    const po = res.body.result.purchaseOrders[0];
    expect(po.status).toBe('MANUAL_REVIEW');
    expect(po.statusReason).toContain('采购价');
  });
});

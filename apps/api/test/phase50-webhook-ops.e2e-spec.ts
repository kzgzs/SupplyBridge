// SupplyBridge (c) 2026 www.djkz.top | 开发者: 微信 XTZDDJ / QQ 248197309 / admin@djkz.top
// REBUILT (Route B) — 依据 webhooks/webhook-nonce.service.ts cleanupExpired + webhooks.service.ts connectTest/syncSkus（镜像原件，第50阶段）。原文件事故清零。
// 实库验证 Nonce 有上限批量过期清理（只删过期/批量上限）与旧版 v1 连接测试/SKU 同步。
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PrismaClient } from '@prisma/client';
import { createHmac, randomBytes, randomUUID } from 'node:crypto';
import { WebhooksService } from '../src/webhooks/webhooks.service';
import { WebhookNonceService, DEFAULT_NONCE_CLEANUP_BATCH_SIZE } from '../src/webhooks/webhook-nonce.service';

const prisma = new PrismaClient();
const suffix = `${Date.now()}-${randomBytes(2).toString('hex')}`;
const ids: Record<string, string> = {};
const SECRET = 'whsec-50';
const nonces = new WebhookNonceService(prisma as never);
const service = new WebhooksService(prisma as never, {} as never, nonces);
const v1sig = (raw: Buffer) => 'sha256=' + createHmac('sha256', SECRET).update(raw).digest('hex');

beforeAll(async () => {
  const tenant = await prisma.tenant.create({ data: { name: `WH50-${suffix}`, status: 'ACTIVE' } });
  ids.tenantId = tenant.id;
  const store = await prisma.store.create({ data: { tenantId: tenant.id, platform: 'WOOCOMMERCE', externalId: `st-${suffix}`, name: '商城', webhookSecret: SECRET } });
  ids.storeId = store.id;
});
afterAll(async () => {
  const t = ids.tenantId;
  await prisma.webhookNonce.deleteMany({ where: { tenantId: t } });
  await prisma.productSku.deleteMany({ where: { tenantId: t } });
  await prisma.product.deleteMany({ where: { tenantId: t } });
  await prisma.store.deleteMany({ where: { tenantId: t } });
  await prisma.tenant.deleteMany({ where: { id: t } });
  await prisma.$disconnect();
});

describe('Nonce 过期清理', () => {
  it('只删除过期 Nonce，保留未过期', async () => {
    const now = new Date();
    const past = new Date(now.getTime() - 1000);
    const future = new Date(now.getTime() + 60000);
    await prisma.webhookNonce.createMany({ data: [
      { tenantId: ids.tenantId, storeId: ids.storeId, nonce: randomUUID(), eventId: randomUUID(), expiresAt: past },
      { tenantId: ids.tenantId, storeId: ids.storeId, nonce: randomUUID(), eventId: randomUUID(), expiresAt: past },
      { tenantId: ids.tenantId, storeId: ids.storeId, nonce: randomUUID(), eventId: randomUUID(), expiresAt: future },
    ] });
    const deleted = await nonces.cleanupExpired(now);
    expect(deleted).toBe(2);
    const remaining = await prisma.webhookNonce.count({ where: { tenantId: ids.tenantId } });
    expect(remaining).toBe(1);
  });
  it('批量上限生效', async () => {
    const past = new Date(Date.now() - 1000);
    await prisma.webhookNonce.createMany({ data: Array.from({ length: 5 }, () => ({ tenantId: ids.tenantId, storeId: ids.storeId, nonce: randomUUID(), eventId: randomUUID(), expiresAt: past })) });
    const deleted = await nonces.cleanupExpired(new Date(), 2);
    expect(deleted).toBe(2);
  });
  it('非法批量回退默认值', async () => {
    const deleted = await nonces.cleanupExpired(new Date(), 0);
    expect(deleted).toBeGreaterThanOrEqual(0);
    expect(DEFAULT_NONCE_CLEANUP_BATCH_SIZE).toBe(500);
  });
});

describe('旧版 v1 连接测试与 SKU 同步', () => {
  it('connectTest 规范化 siteUrl origin', async () => {
    const input = { eventId: randomUUID(), topic: 'connect.test', timestamp: String(Math.floor(Date.now() / 1000)), siteUrl: 'https://shop.example.com/path?q=1' };
    const raw = Buffer.from(JSON.stringify(input));
    const res = await service.connectTest(ids.tenantId, ids.storeId, v1sig(raw), undefined, raw, input as never);
    expect(res.ok).toBe(true);
    expect(res.siteUrl).toBe('https://shop.example.com');
    const store = await prisma.store.findUnique({ where: { id: ids.storeId } });
    expect((store!.settings as { siteUrl: string }).siteUrl).toBe('https://shop.example.com');
  });
  it('syncSkus 创建商品与 SKU 并幂等', async () => {
    const input = { eventId: randomUUID(), skus: [{ externalId: `p-${suffix}`, sku: `sku-${suffix}`, title: '商品A', price: '50' }] };
    const raw = Buffer.from(JSON.stringify(input));
    const res = await service.syncSkus(ids.tenantId, ids.storeId, v1sig(raw), undefined, raw, input as never);
    expect(res.ok).toBe(true);
    expect(res.createdProducts).toBe(1);
    expect(res.createdSkus).toBe(1);
    const raw2 = Buffer.from(JSON.stringify(input));
    const res2 = await service.syncSkus(ids.tenantId, ids.storeId, v1sig(raw2), undefined, raw2, input as never);
    expect(res2.createdProducts).toBe(0);
    expect(res2.createdSkus).toBe(0);
  });
  it('签名无效拒绝', async () => {
    const input = { eventId: randomUUID(), skus: [{ externalId: 'x', sku: 'y', title: 't', price: '1' }] };
    const raw = Buffer.from(JSON.stringify(input));
    await expect(service.syncSkus(ids.tenantId, ids.storeId, 'sha256=' + '0'.repeat(64), undefined, raw, input as never)).rejects.toThrow();
  });
});

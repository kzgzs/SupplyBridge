// SupplyBridge (c) 2026 www.djkz.top | 开发者: 微信 XTZDDJ / QQ 248197309 / admin@djkz.top
// 第九十五阶段 e2e：WP 售后申请入站（V2 签名契约）落库、幂等、拒签。实库（dev）。
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PrismaClient } from '@prisma/client';
import { createHash, createHmac, randomBytes, randomUUID } from 'node:crypto';
import { BadRequestException, UnauthorizedException } from '@nestjs/common';
import { WebhooksService } from '../src/webhooks/webhooks.service';
import { WebhookNonceService } from '../src/webhooks/webhook-nonce.service';

const prisma = new PrismaClient();
const service = new WebhooksService(prisma as never, {} as never, new WebhookNonceService(prisma as never));
const SECRET = 'as-webhook-secret';
const API_KEY = 'as-api-key';
const suffix = randomBytes(3).toString('hex');
const ids = { tenantId: '', storeId: '', orderId: '' };

function signed(path: string, body: unknown, override: Record<string, string> = {}) {
  const raw = Buffer.from(JSON.stringify(body));
  const timestamp = String(Math.floor(Date.now() / 1000));
  const nonce = randomUUID();
  const canonical = ['SB-ORDER-WEBHOOK-V2', 'POST', path, ids.tenantId, ids.storeId, timestamp, nonce, createHash('sha256').update(raw).digest('hex')].join('\n');
  const headers: Record<string, string> = {
    signature: 'sha256=' + createHmac('sha256', SECRET).update(canonical).digest('hex'),
    apiKey: API_KEY,
    protocol: 'SB-ORDER-WEBHOOK-V2',
    timestamp,
    nonce,
    ...override,
  };
  return { raw, context: { method: 'POST', path, headers } };
}

beforeAll(async () => {
  const tenant = await prisma.tenant.create({ data: { name: `AS95-${suffix}`, status: 'ACTIVE' } });
  ids.tenantId = tenant.id;
  const store = await prisma.store.create({ data: { tenantId: tenant.id, platform: 'WOOCOMMERCE', externalId: `st-${suffix}`, name: '商城', webhookSecret: SECRET, apiKey: API_KEY } });
  ids.storeId = store.id;
  const product = await prisma.product.create({ data: { tenantId: tenant.id, storeId: store.id, externalId: `p-${suffix}`, title: '商品' } });
  const sku = await prisma.productSku.create({ data: { tenantId: tenant.id, productId: product.id, externalSku: `SKU-${suffix}` } });
  const order = await prisma.order.create({
    data: {
      tenantId: tenant.id, storeId: store.id, externalOrderId: `wc-${suffix}`, status: 'COMPLETED', currency: 'CNY',
      items: { create: [{ tenantId: tenant.id, skuId: sku.id, quantity: 2, salePrice: 50, currency: 'CNY', titleSnapshot: '商品', lineTotal: 100 }] },
    },
  });
  ids.orderId = order.id;
});

afterAll(async () => {
  await prisma.afterSalesCase.deleteMany({ where: { tenantId: ids.tenantId } });
  await prisma.order.deleteMany({ where: { id: ids.orderId } });
  await prisma.product.deleteMany({ where: { storeId: ids.storeId } });
  await prisma.store.deleteMany({ where: { id: ids.storeId } });
  await prisma.tenant.deleteMany({ where: { id: ids.tenantId } });
  await prisma.$disconnect();
});

describe('售后申请入站（V2 签名）', () => {
  const path = () => `/api/v1/webhooks/${ids.tenantId}/${ids.storeId}/after-sales`;
  const body = () => ({ externalOrderId: `wc-${suffix}`, type: 'REFUND', reason: '订单退款', currency: 'CNY', items: [{ sku: `SKU-${suffix}`, quantity: 1, title: '商品' }] });

  it('合法签名落库售后单与明细；重复推送幂等', async () => {
    const { raw, context } = signed(path(), body());
    const r = await service.receiveAfterSales(ids.tenantId, ids.storeId, context as never, raw, body());
    expect(r.ok).toBe(true);
    const caseRow = await prisma.afterSalesCase.findUnique({ where: { id: r.caseId }, include: { items: true } });
    expect(caseRow!.type).toBe('REFUND');
    expect(caseRow!.status).toBe('REQUESTED');
    expect(Number(caseRow!.refundAmount)).toBe(50);
    expect(caseRow!.items).toHaveLength(1);
    const again = await service.receiveAfterSales(ids.tenantId, ids.storeId, signed(path(), body()).context as never, signed(path(), body()).raw, body());
    expect(again.duplicate).toBe(true);
  });

  it('篡改签名/缺协议头/过期时间戳均拒绝', async () => {
    const bad = signed(path(), body(), { signature: 'sha256=' + '0'.repeat(64) });
    await expect(service.receiveAfterSales(ids.tenantId, ids.storeId, bad.context as never, bad.raw, body())).rejects.toBeInstanceOf(UnauthorizedException);
    const noProto = signed(path(), body(), { protocol: '' });
    await expect(service.receiveAfterSales(ids.tenantId, ids.storeId, noProto.context as never, noProto.raw, body())).rejects.toBeInstanceOf(UnauthorizedException);
    const old = signed(path(), body(), { timestamp: String(Math.floor(Date.now() / 1000) - 4000) });
    await expect(service.receiveAfterSales(ids.tenantId, ids.storeId, old.context as never, old.raw, body())).rejects.toBeInstanceOf(BadRequestException);
  });

  it('SKU 不匹配拒绝', async () => {
    const b = { ...body(), items: [{ sku: 'not-exist', quantity: 1 }] };
    const { raw, context } = signed(path(), b);
    await expect(service.receiveAfterSales(ids.tenantId, ids.storeId, context as never, raw, b)).rejects.toBeInstanceOf(BadRequestException);
  });
});
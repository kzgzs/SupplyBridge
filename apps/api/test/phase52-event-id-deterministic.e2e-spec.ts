// SupplyBridge (c) 2026 www.djkz.top | 开发者: 微信 XTZDDJ / QQ 248197309 / admin@djkz.top
// REBUILT (Route B) — 依据 webhooks/webhooks.service.ts receiveOrder 事件幂等/冲突分支（镜像原件，第52阶段）。原文件事故清零。
// 实库验证 eventId 确定性幂等：同事件同体幂等重复、同事件异体内容冲突、异事件同订单走更新。
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PrismaClient } from '@prisma/client';
import { randomBytes, randomUUID } from 'node:crypto';
import { ConflictException } from '@nestjs/common';
import { WebhooksService } from '../src/webhooks/webhooks.service';
import { WebhookNonceService } from '../src/webhooks/webhook-nonce.service';
import { ORDER_WEBHOOK_PROTOCOL_VERSION, buildOrderWebhookCanonical, hashOrderWebhookRawBody, signOrderWebhookCanonical } from '../src/webhooks/webhook-protocol';

const prisma = new PrismaClient();
const suffix = `${Date.now()}-${randomBytes(2).toString('hex')}`;
const ids: Record<string, string> = {};
const SECRET = 'whsec-52';
let updateCalls = 0;
const ingestion = { ingest: async () => ({ orderId: 'stub' }), applyOrderUpdate: async () => { updateCalls += 1; return { updated: true }; } } as never;
const service = new WebhooksService(prisma as never, ingestion, new WebhookNonceService(prisma as never));

function makeInput(externalOrderId: string, eventId: string, status = 'paid') {
  return { eventId, topic: 'order.created', externalOrderId, status, currency: 'CNY', items: [{ sku: 'S1', title: '商品', quantity: 1, salePrice: 50 }] } as never;
}
function build(input: unknown) {
  const rawBody = Buffer.from(JSON.stringify(input));
  const timestamp = String(Math.floor(Date.now() / 1000));
  const nonce = randomUUID();
  const canonical = buildOrderWebhookCanonical({ version: ORDER_WEBHOOK_PROTOCOL_VERSION, method: 'POST', path: `/api/v1/webhooks/${ids.tenantId}/${ids.storeId}/orders`, tenantId: ids.tenantId, storeId: ids.storeId, timestamp, nonce, bodyHash: hashOrderWebhookRawBody(rawBody) });
  return { context: { method: 'POST', path: `/api/v1/webhooks/${ids.tenantId}/${ids.storeId}/orders`, headers: { protocol: ORDER_WEBHOOK_PROTOCOL_VERSION, timestamp, nonce, signature: signOrderWebhookCanonical(SECRET, canonical) } }, rawBody };
}
async function receive(input: never) { const { context, rawBody } = build(input); return service.receiveOrder(ids.tenantId, ids.storeId, context, rawBody, input); }

beforeAll(async () => {
  const tenant = await prisma.tenant.create({ data: { name: `WH52-${suffix}`, status: 'ACTIVE' } });
  ids.tenantId = tenant.id;
  const store = await prisma.store.create({ data: { tenantId: tenant.id, platform: 'WOOCOMMERCE', externalId: `st-${suffix}`, name: '商城', webhookSecret: SECRET } });
  ids.storeId = store.id;
  const order = await prisma.order.create({ data: { tenantId: tenant.id, storeId: store.id, externalOrderId: `existing-${suffix}`, status: 'PAID' } });
  ids.orderId = order.id;
});
afterAll(async () => {
  const t = ids.tenantId;
  await prisma.webhookNonce.deleteMany({ where: { tenantId: t } });
  await prisma.webhookEvent.deleteMany({ where: { tenantId: t } });
  await prisma.auditLog.deleteMany({ where: { tenantId: t } });
  await prisma.order.deleteMany({ where: { tenantId: t } });
  await prisma.store.deleteMany({ where: { tenantId: t } });
  await prisma.tenant.deleteMany({ where: { id: t } });
  await prisma.$disconnect();
});

describe('eventId 确定性幂等', () => {
  it('同事件同请求体 -> 幂等重复', async () => {
    const eventId = randomUUID();
    const input = makeInput(`idem-${suffix}`, eventId);
    const first = await receive(input);
    expect(first.duplicate).toBe(false);
    const second = await receive(input);
    expect(second.duplicate).toBe(true);
    expect(second.idempotent).toBe(true);
  });
  it('同事件不同请求体 -> 内容冲突', async () => {
    const eventId = randomUUID();
    await receive(makeInput(`conf-${suffix}`, eventId, 'paid'));
    await expect(receive(makeInput(`conf-${suffix}`, eventId, 'processing'))).rejects.toThrow('EVENT_CONTENT_CONFLICT');
  });
  it('异事件同外部订单 -> 走更新路径', async () => {
    const before = updateCalls;
    const res = await receive(makeInput(`existing-${suffix}`, randomUUID()));
    expect(res.updated).toBe(true);
    expect(updateCalls).toBe(before + 1);
  });
  it('预置同哈希事件 -> 幂等命中', async () => {
    const eventId = randomUUID();
    const input = makeInput(`pre-${suffix}`, eventId);
    const requestHash = hashOrderWebhookRawBody(Buffer.from(JSON.stringify(input)));
    await prisma.webhookEvent.create({ data: { tenantId: ids.tenantId, storeId: ids.storeId, eventId, topic: 'order.created', payload: input as never, requestHash, signatureValid: true, status: 'RECEIVED' } });
    const res = await receive(input);
    expect(res.duplicate).toBe(true);
    expect(res.idempotent).toBe(true);
  });
});

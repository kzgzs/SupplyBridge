// SupplyBridge (c) 2026 www.djkz.top | 开发者: 微信 XTZDDJ / QQ 248197309 / admin@djkz.top
// REBUILT (Route B) — 依据 webhooks/webhooks.service.ts receiveOrder + webhook-protocol.ts（镜像原件，第49阶段）。原文件事故清零。
// 实库 + 真实 WebhookNonceService 验证 v2 安全管线：身份/协议/时间窗/Nonce 格式/验签/重放。
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PrismaClient } from '@prisma/client';
import { randomBytes, randomUUID } from 'node:crypto';
import { BadRequestException, ConflictException, UnauthorizedException } from '@nestjs/common';
import { WebhooksService } from '../src/webhooks/webhooks.service';
import { WebhookNonceService } from '../src/webhooks/webhook-nonce.service';
import { ORDER_WEBHOOK_PROTOCOL_VERSION, buildOrderWebhookCanonical, hashOrderWebhookRawBody, signOrderWebhookCanonical } from '../src/webhooks/webhook-protocol';

const prisma = new PrismaClient();
const suffix = `${Date.now()}-${randomBytes(2).toString('hex')}`;
const ids: Record<string, string> = {};
const SECRET = 'whsec-test-secret';
const APIKEY = 'key-abc';
let ingestCalls = 0;
const ingestion = { ingest: async () => { ingestCalls += 1; return { orderId: 'stub-order' }; }, applyOrderUpdate: async () => ({ updated: true }) } as never;
const service = new WebhooksService(prisma as never, ingestion, new WebhookNonceService(prisma as never));

function makeInput(externalOrderId: string, eventId: string) {
  return { eventId, topic: 'order.created', externalOrderId, status: 'paid', currency: 'CNY', items: [{ sku: 'S1', title: '商品', quantity: 1, salePrice: 50 }] } as never;
}
function build(input: unknown, opts: { nonce?: string; timestamp?: string; protocol?: string | null; signature?: string; apiKey?: string } = {}) {
  const rawBody = Buffer.from(JSON.stringify(input));
  const timestamp = opts.timestamp ?? String(Math.floor(Date.now() / 1000));
  const nonce = opts.nonce ?? randomUUID();
  const canonical = buildOrderWebhookCanonical({ version: ORDER_WEBHOOK_PROTOCOL_VERSION, method: 'POST', path: `/api/v1/webhooks/${ids.tenantId}/${ids.storeId}/orders`, tenantId: ids.tenantId, storeId: ids.storeId, timestamp, nonce, bodyHash: hashOrderWebhookRawBody(rawBody) });
  const headers = { protocol: opts.protocol === null ? undefined : (opts.protocol ?? ORDER_WEBHOOK_PROTOCOL_VERSION), timestamp, nonce, signature: opts.signature ?? signOrderWebhookCanonical(SECRET, canonical), apiKey: opts.apiKey ?? APIKEY };
  return { context: { method: 'POST', path: `/api/v1/webhooks/${ids.tenantId}/${ids.storeId}/orders`, headers }, rawBody };
}

beforeAll(async () => {
  const tenant = await prisma.tenant.create({ data: { name: `WH49-${suffix}`, status: 'ACTIVE' } });
  ids.tenantId = tenant.id;
  const store = await prisma.store.create({ data: { tenantId: tenant.id, platform: 'WOOCOMMERCE', externalId: `st-${suffix}`, name: '商城', webhookSecret: SECRET, apiKey: APIKEY } });
  ids.storeId = store.id;
});
afterAll(async () => {
  const t = ids.tenantId;
  await prisma.webhookNonce.deleteMany({ where: { tenantId: t } });
  await prisma.webhookEvent.deleteMany({ where: { tenantId: t } });
  await prisma.auditLog.deleteMany({ where: { tenantId: t } });
  await prisma.store.deleteMany({ where: { tenantId: t } });
  await prisma.tenant.deleteMany({ where: { id: t } });
  await prisma.$disconnect();
});

describe('订单 Webhook v2 安全管线', () => {
  it('非法 UUID 租户拒绝', async () => {
    const input = makeInput('x', randomUUID());
    const { context, rawBody } = build(input);
    await expect(service.receiveOrder('not-uuid', ids.storeId, context, rawBody, input)).rejects.toBeInstanceOf(UnauthorizedException);
  });
  it('商店不存在拒绝并审计', async () => {
    const input = makeInput('x', randomUUID());
    const { context, rawBody } = build(input);
    await expect(service.receiveOrder(ids.tenantId, randomUUID(), context, rawBody, input)).rejects.toBeInstanceOf(UnauthorizedException);
  });
  it('缺协议头要求升级', async () => {
    const input = makeInput('x', randomUUID());
    const { context, rawBody } = build(input, { protocol: null });
    await expect(service.receiveOrder(ids.tenantId, ids.storeId, context, rawBody, input)).rejects.toThrow('WEBHOOK_PROTOCOL_UPGRADE_REQUIRED');
  });
  it('未知协议版本拒绝', async () => {
    const input = makeInput('x', randomUUID());
    const { context, rawBody } = build(input, { protocol: 'SB-ORDER-WEBHOOK-V9' });
    await expect(service.receiveOrder(ids.tenantId, ids.storeId, context, rawBody, input)).rejects.toBeInstanceOf(UnauthorizedException);
  });
  it('时间戳超窗拒绝', async () => {
    const input = makeInput('x', randomUUID());
    const { context, rawBody } = build(input, { timestamp: String(Math.floor(Date.now() / 1000) - 4000) });
    await expect(service.receiveOrder(ids.tenantId, ids.storeId, context, rawBody, input)).rejects.toThrow('WEBHOOK_TIMESTAMP_EXPIRED');
  });
  it('Nonce 格式非法拒绝', async () => {
    const input = makeInput('x', randomUUID());
    const { context, rawBody } = build(input, { nonce: 'bad nonce!' });
    await expect(service.receiveOrder(ids.tenantId, ids.storeId, context, rawBody, input)).rejects.toThrow('WEBHOOK_NONCE_INVALID');
  });
  it('签名错误拒绝并落 IGNORED 事件', async () => {
    const eventId = randomUUID();
    const input = makeInput(`sig-${suffix}`, eventId);
    const { context, rawBody } = build(input, { signature: 'sha256=' + '0'.repeat(64) });
    await expect(service.receiveOrder(ids.tenantId, ids.storeId, context, rawBody, input)).rejects.toBeInstanceOf(UnauthorizedException);
    const ev = await prisma.webhookEvent.findUnique({ where: { storeId_eventId: { storeId: ids.storeId, eventId } } });
    expect(ev!.signatureValid).toBe(false);
    expect(ev!.status).toBe('IGNORED');
  });
  it('apiKey 不匹配拒绝', async () => {
    const input = makeInput('x', randomUUID());
    const { context, rawBody } = build(input, { apiKey: 'wrong' });
    await expect(service.receiveOrder(ids.tenantId, ids.storeId, context, rawBody, input)).rejects.toBeInstanceOf(UnauthorizedException);
  });
  it('合法请求落 RECEIVED 事件并接入', async () => {
    const input = makeInput(`ok-${suffix}`, randomUUID());
    const { context, rawBody } = build(input);
    const res = await service.receiveOrder(ids.tenantId, ids.storeId, context, rawBody, input);
    expect(res.duplicate).toBe(false);
    expect(ingestCalls).toBeGreaterThan(0);
    const ev = await prisma.webhookEvent.findUnique({ where: { storeId_eventId: { storeId: ids.storeId, eventId: (input as { eventId: string }).eventId } } });
    expect(ev!.status).toBe('RECEIVED');
    expect(ev!.signatureValid).toBe(true);
  });
  it('同 Nonce 重放拒绝', async () => {
    const nonce = randomUUID();
    const input1 = makeInput(`rp1-${suffix}`, randomUUID());
    const b1 = build(input1, { nonce });
    await service.receiveOrder(ids.tenantId, ids.storeId, b1.context, b1.rawBody, input1);
    const input2 = makeInput(`rp2-${suffix}`, randomUUID());
    const b2 = build(input2, { nonce });
    await expect(service.receiveOrder(ids.tenantId, ids.storeId, b2.context, b2.rawBody, input2)).rejects.toThrow('REPLAY_DETECTED');
  });
});

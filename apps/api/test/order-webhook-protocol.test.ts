// SupplyBridge (c) 2026 www.djkz.top | 开发者: 微信 XTZDDJ / QQ 248197309 / admin@djkz.top
// REBUILT (Route B) — 依据 webhook-protocol.ts（镜像原件）与共享向量 order-webhook-vectors.json。
// 原文件事故清零。验证订单 Webhook v2 协议 TS↔PHP 逐字节一致及时间戳/Nonce 边界（第49/50阶段）。
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  buildOrderWebhookCanonical, signOrderWebhookCanonical, hashOrderWebhookRawBody,
  verifyOrderWebhookSignature, validateOrderWebhookTimestamp, isValidOrderWebhookNonce,
  ORDER_WEBHOOK_PROTOCOL_VERSION, ORDER_WEBHOOK_TIMESTAMP_WINDOW_SECONDS, ORDER_WEBHOOK_NONCE_TTL_SECONDS,
} from '../src/webhooks/webhook-protocol';

const vectors = JSON.parse(
  readFileSync(resolve(__dirname, '../../../plugins/woocommerce-supplybridge/tests/fixtures/order-webhook-vectors.json'), 'utf8'),
);

describe('订单 Webhook 安全协议 v2（TS↔PHP 共享向量）', () => {
  it('协议常量为契约值', () => {
    expect(ORDER_WEBHOOK_PROTOCOL_VERSION).toBe('SB-ORDER-WEBHOOK-V2');
    expect(ORDER_WEBHOOK_TIMESTAMP_WINDOW_SECONDS).toBe(300);
    expect(ORDER_WEBHOOK_NONCE_TTL_SECONDS).toBe(900);
  });

  it('canonical 八段与向量一致', () => {
    for (const c of vectors.cases) {
      const canonical = buildOrderWebhookCanonical({
        version: vectors.version, method: c.method, path: c.path, tenantId: c.tenantId,
        storeId: c.storeId, timestamp: c.timestamp, nonce: c.nonce, bodyHash: c.expected.bodyHash,
      });
      expect(canonical, c.name).toBe(c.expected.canonical);
    }
  });

  it('bodyHash 使用原始 body（含中文/斜杠不重新序列化）', () => {
    for (const c of vectors.cases) {
      expect(hashOrderWebhookRawBody(c.rawBody), c.name).toBe(c.expected.bodyHash);
    }
  });

  it('signature 与向量一致且可验签', () => {
    for (const c of vectors.cases) {
      const sig = signOrderWebhookCanonical(vectors.secret, c.expected.canonical);
      expect(sig, c.name).toBe(c.expected.signature);
      expect(verifyOrderWebhookSignature(vectors.secret, c.expected.canonical, sig)).toBe(true);
      expect(verifyOrderWebhookSignature(vectors.secret, c.expected.canonical, sig.slice(7))).toBe(true);
    }
  });

  it('篡改 body 或错误密钥验签失败', () => {
    const c = vectors.cases[0];
    expect(verifyOrderWebhookSignature(vectors.secret, c.expected.canonical + 'x', c.expected.signature)).toBe(false);
    expect(verifyOrderWebhookSignature('wrong-secret', c.expected.canonical, c.expected.signature)).toBe(false);
    expect(verifyOrderWebhookSignature(vectors.secret, c.expected.canonical, undefined)).toBe(false);
  });

  it('时间戳窗口 ±300 秒边界', () => {
    const now = 1700000000;
    expect(validateOrderWebhookTimestamp(String(now), now).ok).toBe(true);
    expect(validateOrderWebhookTimestamp(String(now - 300), now).ok).toBe(true);
    expect(validateOrderWebhookTimestamp(String(now + 300), now).ok).toBe(true);
    expect(validateOrderWebhookTimestamp(String(now - 301), now)).toEqual({ ok: false, code: 'WEBHOOK_TIMESTAMP_EXPIRED' });
    expect(validateOrderWebhookTimestamp(undefined, now)).toEqual({ ok: false, code: 'WEBHOOK_TIMESTAMP_MISSING' });
    expect(validateOrderWebhookTimestamp('abc', now)).toEqual({ ok: false, code: 'WEBHOOK_TIMESTAMP_INVALID' });
  });

  it('Nonce 白名单 8-64 位十六进制与连字符', () => {
    expect(isValidOrderWebhookNonce('abcdef01')).toBe(true);
    expect(isValidOrderWebhookNonce('ABCDEF01-0000')).toBe(true);
    expect(isValidOrderWebhookNonce('short')).toBe(false);
    expect(isValidOrderWebhookNonce('zzzzzzzz')).toBe(false);
    expect(isValidOrderWebhookNonce(undefined)).toBe(false);
  });
});

// SupplyBridge (c) 2026 www.djkz.top | 开发者: 微信 XTZDDJ / QQ 248197309 / admin@djkz.top
import { createHash, createHmac, timingSafeEqual } from 'node:crypto';

/**
 * 第四十九阶段：WooCommerce 订单 Webhook 安全协议（插件 → SaaS，v2）。
 *
 * 与 1688 Bridge（SaaS → 插件）是两条方向不同、密钥共享但 Canonical 不同的协议，
 * 不得混用同一组向量；本文件只负责订单 Webhook 入口的协议部件，
 * TS 与 PHP 双端必须对同一份 order-webhook-vectors.json 产出逐字节一致的结果。
 */

/** 协议版本标识，同时作为 Canonical 第一段与请求头值。 */
export const ORDER_WEBHOOK_PROTOCOL_VERSION = 'SB-ORDER-WEBHOOK-V2';

/** 时间戳允许偏差：过去/未来各 300 秒，集中定义，禁止在 Controller/Service 另写硬编码。 */
export const ORDER_WEBHOOK_TIMESTAMP_WINDOW_SECONDS = 300;

/** Nonce 持久化有效期 900 秒；过期 Nonce 记录可清理，业务事件记录不清理。 */
export const ORDER_WEBHOOK_NONCE_TTL_SECONDS = 900;

/** 请求头命名沿用既有 X-SupplyBridge-* 体系，不新造命名风格。 */
export const ORDER_WEBHOOK_HEADERS = {
  protocol: 'x-supplybridge-protocol',
  timestamp: 'x-supplybridge-timestamp',
  nonce: 'x-supplybridge-nonce',
  signature: 'x-supplybridge-signature',
  apiKey: 'x-supplybridge-api-key',
} as const;

export interface OrderWebhookCanonicalParts {
  version: string;
  method: string;
  path: string;
  tenantId: string;
  storeId: string;
  timestamp: string;
  nonce: string;
  bodyHash: string;
}

export type TimestampValidation =
  | { ok: true }
  | { ok: false; code: 'WEBHOOK_TIMESTAMP_MISSING' | 'WEBHOOK_TIMESTAMP_INVALID' | 'WEBHOOK_TIMESTAMP_EXPIRED' };

/**
 * Canonical 八段换行拼接，字段顺序为协议契约的一部分，双端禁止各自调整：
 * version \n method \n path \n tenantId \n storeId \n timestamp \n nonce \n bodyHash
 */
export function buildOrderWebhookCanonical(parts: OrderWebhookCanonicalParts): string {
  return [
    parts.version,
    parts.method,
    parts.path,
    parts.tenantId,
    parts.storeId,
    parts.timestamp,
    parts.nonce,
    parts.bodyHash,
  ].join('\n');
}

/** 基于实际接收的原始请求体计算 SHA-256，禁止把 JSON 重新序列化后再算。 */
export function hashOrderWebhookRawBody(rawBody: Buffer | string): string {
  return createHash('sha256').update(rawBody).digest('hex');
}

/** 使用商店自己的 webhookSecret 计算 HMAC-SHA256，禁止使用平台统一密钥。 */
export function signOrderWebhookCanonical(webhookSecret: string, canonical: string): string {
  return 'sha256=' + createHmac('sha256', webhookSecret).update(canonical).digest('hex');
}

/** 常量时间比较验签，兼容带/不带 sha256= 前缀的签名。 */
export function verifyOrderWebhookSignature(
  webhookSecret: string,
  canonical: string,
  providedSignature: string | undefined,
): boolean {
  if (!providedSignature) return false;
  const normalized = providedSignature.startsWith('sha256=')
    ? providedSignature.slice(7)
    : providedSignature;
  const provided = Buffer.from(normalized, 'hex');
  const expected = createHmac('sha256', webhookSecret).update(canonical).digest();
  return provided.length === expected.length && timingSafeEqual(provided, expected);
}

/**
 * Unix 秒级时间戳校验。now 由调用方注入，便于固定时间做边界测试。
 * 缺失/空、非数字、超出 ±300 秒窗口分别给出明确错误码，不伪造事件时间。
 */
export function validateOrderWebhookTimestamp(
  timestamp: string | undefined,
  nowSeconds: number,
): TimestampValidation {
  if (timestamp === undefined || timestamp === '') {
    return { ok: false, code: 'WEBHOOK_TIMESTAMP_MISSING' };
  }
  if (!/^[1-9][0-9]{9}$/.test(timestamp)) {
    return { ok: false, code: 'WEBHOOK_TIMESTAMP_INVALID' };
  }
  const value = Number(timestamp);
  if (Math.abs(value - nowSeconds) > ORDER_WEBHOOK_TIMESTAMP_WINDOW_SECONDS) {
    return { ok: false, code: 'WEBHOOK_TIMESTAMP_EXPIRED' };
  }
  return { ok: true };
}

/** Nonce 格式与 PHP 端执行器保持同一宽松白名单：8-64 位十六进制与连字符。 */
export function isValidOrderWebhookNonce(nonce: string | undefined): boolean {
  return typeof nonce === 'string' && /^[0-9a-fA-F-]{8,64}$/.test(nonce);
}

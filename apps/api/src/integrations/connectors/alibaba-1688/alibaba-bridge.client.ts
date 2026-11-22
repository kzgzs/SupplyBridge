// SupplyBridge (c) 2026 www.djkz.top | 开发者: 微信 XTZDDJ / QQ 248197309 / admin@djkz.top
import { createHash, createHmac, randomUUID } from 'node:crypto';
import type { AlibabaBridgeRequest, AlibabaBridgeResponse } from './alibaba-bridge.types';

/**
 * 第四十五阶段：签名协议的纯函数部件。
 * TS 与 PHP 双端必须对同一份固定向量产出完全一致的 canonical/signature，
 * 因此从 execute() 中抽出，便于用共享 JSON 向量做跨语言协议测试（可注入固定时间戳/Nonce）。
 */
export interface BridgeCanonicalParts {
  method: string;
  path: string;
  host: string;
  tenantId: string;
  storeId: string;
  timestamp: string;
  nonce: string;
  bodyHash: string;
}

/** 与 PHP 端 SupplyBridge_Signature::canonical() 严格一致的八段换行拼接。 */
export function buildBridgeCanonicalString(parts: BridgeCanonicalParts): string {
  return [
    parts.method,
    parts.path,
    parts.host,
    parts.tenantId,
    parts.storeId,
    parts.timestamp,
    parts.nonce,
    parts.bodyHash,
  ].join('\n');
}

/** 与 PHP 端 SupplyBridge_Signature::sign() 严格一致：sha256= 前缀 + HMAC-SHA256 hex。 */
export function signBridgeCanonical(webhookSecret: string, canonical: string): string {
  return 'sha256=' + createHmac('sha256', webhookSecret).update(canonical).digest('hex');
}

/** 原始请求体的 SHA-256 hex，双端对同一 JSON 字符串计算。 */
export function hashBridgeRawBody(rawBody: string): string {
  return createHash('sha256').update(rawBody).digest('hex');
}

export class AlibabaBridgeClient {
  constructor(private readonly getTimeout = () => 15_000) {}

  private assertTransport(url: URL): void {
    const isLocalHost = ['localhost', '127.0.0.1', '::1'].includes(url.hostname);
    if (url.protocol === 'https:') return;
    if (process.env.NODE_ENV !== 'production' && isLocalHost) return;
    throw new Error('生产环境的 1688 Bridge 必须使用 HTTPS');
  }

  async execute(input: {
    baseUrl: string;
    webhookSecret: string;
    storeId: string;
    request: AlibabaBridgeRequest;
  }): Promise<AlibabaBridgeResponse> {
    const parsedBase = new URL(input.baseUrl);
    this.assertTransport(parsedBase);
    const url = new URL('/wp-json/supplybridge/v1/alibaba-executor', parsedBase);
    const raw = JSON.stringify(input.request);
    const timestamp = Math.floor(Date.now() / 1000).toString();
    const nonce = randomUUID();
    const canonical = buildBridgeCanonicalString({
      method: 'POST',
      path: url.pathname,
      host: url.host,
      tenantId: input.request.tenantId ?? '',
      storeId: input.storeId,
      timestamp,
      nonce,
      bodyHash: hashBridgeRawBody(raw),
    });
    const signature = signBridgeCanonical(input.webhookSecret, canonical);
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.getTimeout());
    try {
      const response = await fetch(url, {
        method: 'POST',
        redirect: 'manual',
        headers: {
          'Content-Type': 'application/json',
          'X-SB-Timestamp': timestamp,
          'X-SB-Nonce': nonce,
          'X-SB-Tenant': input.request.tenantId ?? '',
          'X-SB-Store': input.storeId,
          'X-SB-Signature': signature,
        },
        body: raw,
        signal: controller.signal,
      });
      if (!response.ok && response.status >= 300 && response.status < 400) {
        throw new Error('Bridge 请求发生跨域重定向，已阻止');
      }
      return (await response.json()) as AlibabaBridgeResponse;
    } finally {
      clearTimeout(timer);
    }
  }
}

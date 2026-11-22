// SupplyBridge (c) 2026 www.djkz.top | 开发者: 微信 XTZDDJ / QQ 248197309 / admin@djkz.top
// REBUILT (Route B) — 依据 alibaba-bridge.client.ts（镜像原件）与共享向量 plugins/.../alibaba-purchase-vectors.json。
// 原文件事故清零。验证 TS 端 canonical/bodyHash/signature 与 PHP 端逐字节一致（第36/45阶段 Bridge 协议）。
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  buildBridgeCanonicalString, signBridgeCanonical, hashBridgeRawBody,
} from '../src/integrations/connectors/alibaba-1688/alibaba-bridge.client';

const vectors = JSON.parse(
  readFileSync(resolve(__dirname, '../../../plugins/woocommerce-supplybridge/tests/fixtures/alibaba-purchase-vectors.json'), 'utf8'),
);

describe('1688 Bridge 签名协议（TS↔PHP 共享向量）', () => {
  it('canonical 八段换行拼接与向量一致', () => {
    for (const c of vectors.cases) {
      const canonical = buildBridgeCanonicalString({
        method: vectors.method, path: vectors.path, host: vectors.host,
        tenantId: c.request.tenantId ?? '', storeId: c.storeId,
        timestamp: c.timestamp, nonce: c.nonce, bodyHash: c.expected.bodyHash,
      });
      expect(canonical, c.name).toBe(c.expected.canonical);
      expect(canonical.split('\n')).toHaveLength(8);
    }
  });

  it('bodyHash 基于原始请求体 SHA-256', () => {
    for (const c of vectors.cases) {
      expect(hashBridgeRawBody(c.rawBody), c.name).toBe(c.expected.bodyHash);
    }
  });

  it('signature 为 sha256= 前缀 HMAC-SHA256，与向量一致', () => {
    for (const c of vectors.cases) {
      const sig = signBridgeCanonical(vectors.secret, c.expected.canonical);
      expect(sig, c.name).toBe(c.expected.signature);
      expect(sig.startsWith('sha256=')).toBe(true);
      expect(sig.slice(7)).toMatch(/^[0-9a-f]{64}$/);
    }
  });

  it('GENERAL 与 FENXIAO 向量均覆盖且模式分离', () => {
    const modes = vectors.cases.filter((c: any) => c.request.mode).map((c: any) => c.request.mode);
    expect(modes).toContain('GENERAL');
    expect(modes).toContain('FENXIAO');
  });
});

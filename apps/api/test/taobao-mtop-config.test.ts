// SupplyBridge (c) 2026 www.djkz.top | 开发者: 微信 XTZDDJ / QQ 248197309 / admin@djkz.top
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { TaobaoMtopConfigService } from '../src/collection/taobao-mtop-config.service';
import { BadRequestException } from '@nestjs/common';

// mock 加密工具：encrypt -> `enc:${plain}`，decrypt -> 去掉前缀，便于断言
vi.mock('../src/common/credential-crypto', () => ({
  encryptCredential: (p: string) => `enc:${p}`,
  decryptCredential: (b: string) => b.replace(/^enc:/, ''),
}));

describe('TaobaoMtopConfigService', () => {
  const tenantId = 't1';

  function buildService(rows: Record<string, any> = {}) {
    const prisma = {
      taobaoMtopConfig: {
        findUnique: vi.fn().mockResolvedValue(rows.taobaoMtopConfig ?? null),
        upsert: vi.fn().mockImplementation(({ create, update }) =>
          Promise.resolve({ ...create, ...update, id: 'cfg1', tokenEnc: update.tokenEnc ?? create.tokenEnc, cookieEnc: update.cookieEnc ?? create.cookieEnc }),
        ),
      },
      auditLog: { create: vi.fn().mockResolvedValue({}) },
    };
    return { prisma, service: new TaobaoMtopConfigService(prisma as any) };
  }

  beforeEach(() => {
    process.env.OAUTH_CREDENTIALS_KEY = undefined;
  });

  it('resolveCredential：有配置时解密返回 token 与 cookie', async () => {
    const { service } = buildService({
      taobaoMtopConfig: { tenantId, tokenEnc: 'enc:TOKEN', cookieEnc: 'enc:COOKIE', enabled: true },
    });
    const cred = await service.resolveCredential(tenantId);
    expect(cred).toEqual({ token: 'TOKEN', cookie: 'COOKIE' });
  });

  it('resolveCredential：未配置返回 undefined', async () => {
    const { service } = buildService({});
    expect(await service.resolveCredential(tenantId)).toBeUndefined();
  });

  it('resolveCredential：停用时返回 undefined', async () => {
    const { service } = buildService({
      taobaoMtopConfig: { tenantId, tokenEnc: 'enc:TOKEN', enabled: false },
    });
    expect(await service.resolveCredential(tenantId)).toBeUndefined();
  });

  it('saveConfig：空配置抛错', async () => {
    const { service } = buildService({});
    await expect(service.saveConfig(tenantId, {}, 'actor')).rejects.toThrow(BadRequestException);
  });

  it('saveConfig：写 token 与 cookie 后返回 hasToken/hasCookie', async () => {
    const { service } = buildService({});
    const res = await service.saveConfig(tenantId, { token: 'T', cookie: 'C' }, 'actor');
    expect(res).toMatchObject({ configured: true, hasToken: true, hasCookie: true });
  });
});

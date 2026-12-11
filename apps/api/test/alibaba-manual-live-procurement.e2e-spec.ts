// SupplyBridge (c) 2026 www.djkz.top | 开发者: 微信 XTZDDJ / QQ 248197309 / admin@djkz.top
// 第五十一阶段：1688 手动凭据（自用入驻）+ 远程验证 + 按供应商真实采购开关。
// 覆盖安全契约：凭据加密入库绝不明文回显、开启真实采购前强制通过商品验证、默认关闭、开关写 supplier.settings。
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PrismaClient } from '@prisma/client';
import { randomBytes, scryptSync } from 'node:crypto';
import { IntegrationsService } from '../src/integrations/integrations.service';
import { CredentialCryptoService } from '../src/integrations/credential-crypto.service';
import { RedisService } from '../src/redis/redis.service';
import { AlibabaOfficialClient } from '../src/integrations/alibaba-official.client';

process.env.OAUTH_CREDENTIALS_KEY ||= randomBytes(32).toString('hex');
const prisma = new PrismaClient();
const redis = new RedisService();
const crypto = new CredentialCryptoService();
const suffix = `${Date.now()}-${randomBytes(2).toString('hex')}`;
const ids: Record<string, string> = {};

let user: { tenantId: string; sub: string; role: string };

// 桩官方客户端：verify/getOffer 成功返回标题；test 走 getOffer。
const stubOfficial = {
  async test(account: any, offerId: string) {
    if (offerId === '111111') throw new Error('1688 商品查询失败：无权限');
    return { checkedAt: new Date().toISOString(), offerId, title: '测试商品' };
  },
} as unknown as AlibabaOfficialClient;

const svc = new IntegrationsService(prisma as never, redis as never, crypto, undefined, stubOfficial);

beforeAll(async () => {
  const tenant = await prisma.tenant.create({ data: { name: `Manual-${suffix}`, status: 'ACTIVE' } });
  ids.tenantId = tenant.id;
  const salt = randomBytes(16).toString('hex');
  const u = await prisma.user.create({ data: { email: `manual-${suffix}@t.com`, name: '管理员', status: 'ACTIVE', passwordHash: `scrypt$${salt}$${scryptSync('pw', salt, 64).toString('hex')}` } });
  ids.userId = u.id;
  user = { tenantId: tenant.id, sub: u.id, role: 'MERCHANT_ADMIN' };
  const supplier = await prisma.supplier.create({ data: { tenantId: tenant.id, name: '供应商A', code: `S-${suffix}`, status: 'ACTIVE', settings: {} } });
  ids.supplierId = supplier.id;
});

afterAll(async () => {
  const t = ids.tenantId;
  await prisma.auditLog.deleteMany({ where: { tenantId: t } });
  await prisma.alibabaSupplierAccountBinding.deleteMany({ where: { tenantId: t } });
  await prisma.integrationAccount.deleteMany({ where: { tenantId: t } });
  await prisma.supplier.deleteMany({ where: { tenantId: t } });
  await prisma.user.deleteMany({ where: { id: ids.userId } });
  await prisma.tenant.deleteMany({ where: { id: t } });
  await prisma.$disconnect();
  await redis.onModuleDestroy();
});

describe('1688 手动凭据与真实采购开关', () => {
  it('手动录入凭据加密入库，响应绝不明文回显 AppSecret', async () => {
    const created = await svc.createManualAccount(user as never, {
      label: '主采购账号',
      appKey: 'appkey-123',
      appSecret: 'supersecret',
      accessToken: 'token-abc',
    });
    ids.accountId = created.id;
    expect(created).not.toHaveProperty('encryptedCredentials');
    expect(JSON.stringify(created)).not.toContain('supersecret');

    const row = await prisma.integrationAccount.findUniqueOrThrow({ where: { id: created.id } });
    expect(row.encryptedCredentials).not.toContain('supersecret');
    const stored = JSON.parse(crypto.decrypt(row.encryptedCredentials));
    expect(stored.appSecret).toBe('supersecret');
    expect(stored.authType).toBe('MANUAL');
    expect(stored.accessToken).toBe('token-abc');
  });

  it('开启真实采购缺少商品 ID 被拒绝', async () => {
    await expect(
      svc.setLiveProcurement(user as never, ids.supplierId, { enabled: true, accountId: ids.accountId }),
    ).rejects.toThrow(/商品 ID/);
  });

  it('开启真实采购验证失败被拒绝，开关保持关闭', async () => {
    await expect(
      svc.setLiveProcurement(user as never, ids.supplierId, { enabled: true, accountId: ids.accountId, offerId: '111111' }),
    ).rejects.toThrow(/无权限/);
    const status = await svc.getLiveProcurementStatus(user as never, ids.supplierId);
    expect(status.liveProcurementEnabled).toBe(false);
  });

  it('验证通过后开启真实采购，写入供应商设置', async () => {
    const r = await svc.setLiveProcurement(user as never, ids.supplierId, { enabled: true, accountId: ids.accountId, offerId: '6112645321' });
    expect(r.liveProcurementEnabled).toBe(true);
    const status = await svc.getLiveProcurementStatus(user as never, ids.supplierId);
    expect(status.liveProcurementEnabled).toBe(true);
    expect(status.verifiedOfferId).toBe('6112645321');
  });

  it('关闭真实采购无需验证', async () => {
    const r = await svc.setLiveProcurement(user as never, ids.supplierId, { enabled: false, accountId: ids.accountId });
    expect(r.liveProcurementEnabled).toBe(false);
    const status = await svc.getLiveProcurementStatus(user as never, ids.supplierId);
    expect(status.liveProcurementEnabled).toBe(false);
  });

  it('远程验证账号成功返回商品标题', async () => {
    const r = await svc.testAccount(user as never, ids.accountId, '6112645321');
    expect(r.title).toBe('测试商品');
    expect(r.offerId).toBe('6112645321');
  });
});

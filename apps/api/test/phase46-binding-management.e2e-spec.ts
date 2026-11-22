// SupplyBridge (c) 2026 www.djkz.top | 开发者: 微信 XTZDDJ / QQ 248197309 / admin@djkz.top
// REBUILT (Route B) — 依据 integrations/integrations.service.ts getBindingOptions/listAllStoreBindings（镜像原件，第46阶段）。原文件事故清零。
// 实库验证绑定管理选项与列表：安全字段/凭据密文不外泄/脱敏标签/默认账号/账号可用性与失效区分/租户隔离。
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PrismaClient } from '@prisma/client';
import { randomBytes } from 'node:crypto';
import { IntegrationsService } from '../src/integrations/integrations.service';

const prisma = new PrismaClient();
const suffix = `${Date.now()}-${randomBytes(2).toString('hex')}`;
const ids: Record<string, string> = {};
const service = new IntegrationsService(prisma as never, {} as never, {} as never);
const user = () => ({ sub: ids.userId, role: 'MERCHANT_ADMIN', tenantId: ids.tenantId }) as never;
const future = () => new Date(Date.now() + 86400000);

beforeAll(async () => {
  const tenant = await prisma.tenant.create({ data: { name: `Bind46-${suffix}`, status: 'ACTIVE' } });
  ids.tenantId = tenant.id;
  const store = await prisma.store.create({ data: { tenantId: tenant.id, platform: 'WOOCOMMERCE', externalId: `st-${suffix}`, name: '商城', webhookSecret: 's' } });
  ids.storeId = store.id;
  const account = await prisma.integrationAccount.create({ data: { tenantId: tenant.id, storeId: store.id, provider: 'ALIBABA_1688', encryptedCredentials: 'SECRET-CIPHER', status: 'ACTIVE', expiresAt: future() } });
  ids.accountId = account.id;
  const noExpiry = await prisma.integrationAccount.create({ data: { tenantId: tenant.id, storeId: null, provider: 'ALIBABA_1688', encryptedCredentials: 'SECRET-CIPHER', status: 'ACTIVE', expiresAt: null } });
  ids.noExpiryAccountId = noExpiry.id;
  const supplier = await prisma.supplier.create({ data: { tenantId: tenant.id, code: `sup-${suffix}`, name: '供应商', status: 'ACTIVE', settings: { alibaba1688: { accountId: account.id } } as never } });
  ids.supplierId = supplier.id;
  await prisma.alibabaSupplierAccountBinding.create({ data: { tenantId: tenant.id, supplierId: supplier.id, storeId: store.id, integrationAccountId: account.id } });
  ids.userId = randomBytes(16).toString('hex');
});
afterAll(async () => {
  const t = ids.tenantId;
  await prisma.alibabaSupplierAccountBinding.deleteMany({ where: { tenantId: t } });
  await prisma.integrationAccount.deleteMany({ where: { tenantId: t } });
  await prisma.supplier.deleteMany({ where: { tenantId: t } });
  await prisma.store.deleteMany({ where: { tenantId: t } });
  await prisma.tenant.deleteMany({ where: { id: t } });
  await prisma.$disconnect();
});

describe('绑定管理选项与列表', () => {
  it('选项返回安全字段且不含凭据密文', async () => {
    const opts = await service.getBindingOptions(user());
    expect(opts.stores.length).toBeGreaterThan(0);
    expect(opts.suppliers.length).toBeGreaterThan(0);
    expect(opts.accounts.length).toBeGreaterThan(0);
    for (const acc of opts.accounts) {
      expect(acc).not.toHaveProperty('encryptedCredentials');
      expect(acc.maskedLabel).toContain('1688 账号');
    }
    expect(JSON.stringify(opts)).not.toContain('SECRET-CIPHER');
  });
  it('供应商默认账号来自 settings', async () => {
    const opts = await service.getBindingOptions(user());
    const sup = opts.suppliers.find((s) => s.id === ids.supplierId);
    expect(sup!.defaultAccountId).toBe(ids.accountId);
  });
  it('无过期时间账号标记 isExpired', async () => {
    const opts = await service.getBindingOptions(user());
    const acc = opts.accounts.find((a) => a.id === ids.noExpiryAccountId);
    expect(acc!.isExpired).toBe(true);
    const active = opts.accounts.find((a) => a.id === ids.accountId);
    expect(active!.isExpired).toBe(false);
  });
  it('列表绑定账号可用且脱敏', async () => {
    const res = await service.listAllStoreBindings(user());
    expect(res.items.length).toBe(1);
    const item = res.items[0];
    expect(item.account.usable).toBe(true);
    expect(item.account.maskedLabel).toContain('1688 账号');
    expect(JSON.stringify(res)).not.toContain('SECRET-CIPHER');
    expect(res.truncated).toBe(false);
  });
  it('账号撤销后绑定仍在但不可用', async () => {
    await prisma.integrationAccount.update({ where: { id: ids.accountId }, data: { status: 'REVOKED' } });
    const res = await service.listAllStoreBindings(user());
    expect(res.items.length).toBe(1);
    expect(res.items[0].account.usable).toBe(false);
    await prisma.integrationAccount.update({ where: { id: ids.accountId }, data: { status: 'ACTIVE' } });
  });
  it('租户隔离：他租户不见数据', async () => {
    const other = { sub: ids.userId, role: 'MERCHANT_ADMIN', tenantId: randomBytes(16).toString('hex') };
    const opts = await service.getBindingOptions(other as never);
    expect(opts.stores.length).toBe(0);
    expect(opts.accounts.length).toBe(0);
    const res = await service.listAllStoreBindings(other as never);
    expect(res.items.length).toBe(0);
  });
});

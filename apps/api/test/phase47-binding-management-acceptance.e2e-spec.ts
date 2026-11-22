// SupplyBridge (c) 2026 www.djkz.top | 开发者: 微信 XTZDDJ / QQ 248197309 / admin@djkz.top
// REBUILT (Route B) — 依据 integrations/integrations.service.ts getBindingOptions/listAllStoreBindings 截断探测（镜像原件，第47阶段）。原文件事故清零。
// 实库批量验证 limit=200 上限：多取 1 条探测截断、返回截断到 200、truncated 标记显式暴露。
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PrismaClient } from '@prisma/client';
import { randomBytes } from 'node:crypto';
import { IntegrationsService } from '../src/integrations/integrations.service';

const prisma = new PrismaClient();
const suffix = `${Date.now()}-${randomBytes(2).toString('hex')}`;
const ids: Record<string, string> = {};
const service = new IntegrationsService(prisma as never, {} as never, {} as never);
const user = () => ({ sub: ids.userId, role: 'MERCHANT_ADMIN', tenantId: ids.tenantId }) as never;
const LIMIT = IntegrationsService.BINDING_OPTION_LIMIT;

beforeAll(async () => {
  const tenant = await prisma.tenant.create({ data: { name: `Bind47-${suffix}`, status: 'ACTIVE' } });
  ids.tenantId = tenant.id;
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

describe('绑定管理截断验收', () => {
  it('上限常量为 200', () => { expect(LIMIT).toBe(200); });
  it('少量数据不截断', async () => {
    await prisma.store.create({ data: { tenantId: ids.tenantId, platform: 'WOOCOMMERCE', externalId: `few-${suffix}`, name: '少量', webhookSecret: 's' } });
    const opts = await service.getBindingOptions(user());
    expect(opts.storesTruncated).toBe(false);
    expect(opts.suppliersTruncated).toBe(false);
    expect(opts.accountsTruncated).toBe(false);
    await prisma.store.deleteMany({ where: { tenantId: ids.tenantId } });
  });
  it('商店超过上限 -> 截断到 200 并标记', async () => {
    await prisma.store.createMany({ data: Array.from({ length: LIMIT + 1 }, (_, i) => ({ tenantId: ids.tenantId, platform: 'WOOCOMMERCE' as const, externalId: `bulk-${suffix}-${i}`, name: `店${i}`, webhookSecret: 's' })) });
    const opts = await service.getBindingOptions(user());
    expect(opts.stores.length).toBe(LIMIT);
    expect(opts.storesTruncated).toBe(true);
    await prisma.store.deleteMany({ where: { tenantId: ids.tenantId } });
  });
  it('账号超过上限 -> 截断到 200 并标记', async () => {
    await prisma.integrationAccount.createMany({ data: Array.from({ length: LIMIT + 1 }, () => ({ tenantId: ids.tenantId, provider: 'ALIBABA_1688' as const, encryptedCredentials: 'enc', status: 'ACTIVE' as const })) });
    const opts = await service.getBindingOptions(user());
    expect(opts.accounts.length).toBe(LIMIT);
    expect(opts.accountsTruncated).toBe(true);
    await prisma.integrationAccount.deleteMany({ where: { tenantId: ids.tenantId } });
  });
  it('绑定列表超过上限 -> 截断到 200 并标记', async () => {
    const account = await prisma.integrationAccount.create({ data: { tenantId: ids.tenantId, provider: 'ALIBABA_1688', encryptedCredentials: 'enc', status: 'ACTIVE', expiresAt: new Date(Date.now() + 86400000) } });
    await prisma.store.createMany({ data: Array.from({ length: LIMIT + 1 }, (_, i) => ({ tenantId: ids.tenantId, platform: 'WOOCOMMERCE' as const, externalId: `bs-${suffix}-${i}`, name: `店${i}`, webhookSecret: 's' })) });
    await prisma.supplier.createMany({ data: Array.from({ length: LIMIT + 1 }, (_, i) => ({ tenantId: ids.tenantId, code: `bsup-${suffix}-${i}`, name: `供${i}`, status: 'ACTIVE' as const })) });
    const stores = await prisma.store.findMany({ where: { tenantId: ids.tenantId }, select: { id: true } });
    const suppliers = await prisma.supplier.findMany({ where: { tenantId: ids.tenantId }, select: { id: true } });
    await prisma.alibabaSupplierAccountBinding.createMany({ data: stores.map((s, i) => ({ tenantId: ids.tenantId, supplierId: suppliers[i].id, storeId: s.id, integrationAccountId: account.id })) });
    const res = await service.listAllStoreBindings(user());
    expect(res.items.length).toBe(LIMIT);
    expect(res.truncated).toBe(true);
    expect(res.limit).toBe(LIMIT);
  });
});

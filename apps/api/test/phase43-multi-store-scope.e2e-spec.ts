// SupplyBridge (c) 2026 www.djkz.top | 开发者: 微信 XTZDDJ / QQ 248197309 / admin@djkz.top
// REBUILT (Route B) — 依据 integrations/alibaba-account-router.service.ts 多商店作用域（镜像原件，第43/45阶段）。原文件事故清零。
// 实库验证同供应商跨商店账号隔离：商店级绑定各店各号/商店级账号不跨店/租户共享默认/绑定优先于默认。
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PrismaClient } from '@prisma/client';
import { randomBytes } from 'node:crypto';
import { AlibabaAccountRouter } from '../src/integrations/alibaba-account-router.service';

const prisma = new PrismaClient();
const suffix = `${Date.now()}-${randomBytes(2).toString('hex')}`;
const ids: Record<string, string> = {};
const router = new AlibabaAccountRouter(prisma as never);
const future = () => new Date(Date.now() + 86400000);
let supCounter = 0;

async function makeSupplier(settings: unknown = {}) {
  return prisma.supplier.create({ data: { tenantId: ids.tenantId, code: `sup-${suffix}-${supCounter++}`, name: '供应商', status: 'ACTIVE', settings: settings as never } });
}
async function makeAccount(storeId: string | null, shared = false) {
  return prisma.integrationAccount.create({ data: { tenantId: ids.tenantId, storeId, provider: 'ALIBABA_1688', encryptedCredentials: 'enc', status: 'ACTIVE', sharedAcrossStores: shared, expiresAt: future() } });
}
async function bind(supplierId: string, storeId: string, accountId: string) {
  return prisma.alibabaSupplierAccountBinding.create({ data: { tenantId: ids.tenantId, supplierId, storeId, integrationAccountId: accountId } });
}

beforeAll(async () => {
  const tenant = await prisma.tenant.create({ data: { name: `Multi43-${suffix}`, status: 'ACTIVE' } });
  ids.tenantId = tenant.id;
  const storeA = await prisma.store.create({ data: { tenantId: tenant.id, platform: 'WOOCOMMERCE', externalId: `a-${suffix}`, name: '店A', webhookSecret: 's' } });
  const storeB = await prisma.store.create({ data: { tenantId: tenant.id, platform: 'WOOCOMMERCE', externalId: `b-${suffix}`, name: '店B', webhookSecret: 's' } });
  ids.storeA = storeA.id; ids.storeB = storeB.id;
  ids.accountA = (await makeAccount(storeA.id)).id;
  ids.accountB = (await makeAccount(storeB.id)).id;
  ids.shared = (await makeAccount(null, true)).id;
  const storeC = await prisma.store.create({ data: { tenantId: tenant.id, platform: 'WOOCOMMERCE', externalId: `c-${suffix}`, name: '店C', webhookSecret: 's' } });
  const storeD = await prisma.store.create({ data: { tenantId: tenant.id, platform: 'WOOCOMMERCE', externalId: `d-${suffix}`, name: '店D', webhookSecret: 's' } });
  ids.storeC = storeC.id; ids.storeD = storeD.id;
  ids.accountC = (await makeAccount(storeC.id)).id;
  const storeE = await prisma.store.create({ data: { tenantId: tenant.id, platform: 'WOOCOMMERCE', externalId: `e-${suffix}`, name: '店E', webhookSecret: 's' } });
  ids.storeE = storeE.id;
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

describe('多商店账号作用域', () => {
  it('同供应商各店绑定各自账号', async () => {
    const supplier = await makeSupplier();
    await bind(supplier.id, ids.storeA, ids.accountA);
    await bind(supplier.id, ids.storeB, ids.accountB);
    const routeA = await router.resolveForPreview({ tenantId: ids.tenantId, storeId: ids.storeA, supplier });
    const routeB = await router.resolveForPreview({ tenantId: ids.tenantId, storeId: ids.storeB, supplier });
    expect(routeA.account.id).toBe(ids.accountA);
    expect(routeB.account.id).toBe(ids.accountB);
    expect(routeA.storeId).toBe(ids.storeA);
    expect(routeB.storeId).toBe(ids.storeB);
  });
  it('商店级账号不能服务其他商店', async () => {
    const supplier = await makeSupplier({ alibaba1688: { accountId: ids.accountA } });
    await expect(router.resolveForPreview({ tenantId: ids.tenantId, storeId: ids.storeB, supplier })).rejects.toMatchObject({ errorCode: 'SUPPLIER_ACCOUNT_MISMATCH' });
  });
  it('租户共享默认账号服务多商店', async () => {
    const supplier = await makeSupplier({ alibaba1688: { accountId: ids.shared } });
    const routeC = await router.resolveForPreview({ tenantId: ids.tenantId, storeId: ids.storeD, supplier });
    const routeD = await router.resolveForPreview({ tenantId: ids.tenantId, storeId: ids.storeE, supplier });
    expect(routeC.account.id).toBe(ids.shared);
    expect(routeD.account.id).toBe(ids.shared);
  });
  it('商店级绑定优先于租户默认', async () => {
    const supplier = await makeSupplier({ alibaba1688: { accountId: ids.shared } });
    await bind(supplier.id, ids.storeC, ids.accountC);
    const routeC = await router.resolveForPreview({ tenantId: ids.tenantId, storeId: ids.storeC, supplier });
    const routeD = await router.resolveForPreview({ tenantId: ids.tenantId, storeId: ids.storeD, supplier });
    expect(routeC.account.id).toBe(ids.accountC);
    expect(routeD.account.id).toBe(ids.shared);
  });
  it('快照校验冻结商店作用域', async () => {
    const route = await router.verifySnapshot({ tenantId: ids.tenantId, integrationAccountId: ids.accountA, routedStoreId: ids.storeA });
    expect(route.account.id).toBe(ids.accountA);
    await expect(router.verifySnapshot({ tenantId: ids.tenantId, integrationAccountId: ids.accountA, routedStoreId: ids.storeB })).rejects.toMatchObject({ errorCode: 'SUPPLIER_ACCOUNT_MISMATCH' });
  });
});

// SupplyBridge (c) 2026 www.djkz.top | 开发者: 微信 XTZDDJ / QQ 248197309 / admin@djkz.top
// REBUILT (Route B) — 依据 integrations/alibaba-account-router.service.ts（镜像原件，第44阶段）。原文件事故清零。
// 实库验证账号确定性路由：商店上下文/租户/未配置/绑定失效/账号状态/商店作用域/候选歧义/快照校验。
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PrismaClient } from '@prisma/client';
import { randomBytes } from 'node:crypto';
import { AlibabaAccountRouter, AlibabaAccountRouteException } from '../src/integrations/alibaba-account-router.service';

const prisma = new PrismaClient();
const suffix = `${Date.now()}-${randomBytes(2).toString('hex')}`;
const ids: Record<string, string> = {};
const router = new AlibabaAccountRouter(prisma as never);
let supCounter = 0;

async function makeSupplier(settings: unknown = {}) {
  return prisma.supplier.create({ data: { tenantId: ids.tenantId, code: `sup-${suffix}-${supCounter++}`, name: '供应商', status: 'ACTIVE', settings: settings as never } });
}
async function makeAccount(opts: { storeId?: string | null; shared?: boolean; expiresAt?: Date | null; tenantId?: string } = {}) {
  return prisma.integrationAccount.create({ data: { tenantId: opts.tenantId ?? ids.tenantId, storeId: opts.storeId === undefined ? null : opts.storeId, provider: 'ALIBABA_1688', encryptedCredentials: 'enc', status: 'ACTIVE', sharedAcrossStores: opts.shared ?? false, expiresAt: opts.expiresAt ?? null } });
}
const code = (e: unknown) => (e as AlibabaAccountRouteException).errorCode;

beforeAll(async () => {
  const tenant = await prisma.tenant.create({ data: { name: `Route-${suffix}`, status: 'ACTIVE' } });
  ids.tenantId = tenant.id;
  const store = await prisma.store.create({ data: { tenantId: tenant.id, platform: 'WOOCOMMERCE', externalId: `st-${suffix}`, name: '商城', webhookSecret: 's' } });
  ids.storeId = store.id;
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

describe('1688 账号确定性路由', () => {
  it('缺商店上下文 -> STORE_CONTEXT_REQUIRED', async () => {
    const supplier = await makeSupplier();
    await expect(router.resolveForPreview({ tenantId: ids.tenantId, storeId: null, supplier })).rejects.toMatchObject({ errorCode: 'STORE_CONTEXT_REQUIRED' });
  });
  it('商店跨租户 -> STORE_TENANT_MISMATCH', async () => {
    const supplier = await makeSupplier();
    await expect(router.resolveForPreview({ tenantId: ids.tenantId, storeId: randomBytes(16).toString('hex'), supplier })).rejects.toMatchObject({ errorCode: 'STORE_TENANT_MISMATCH' });
  });
  it('未绑定账号 -> ACCOUNT_NOT_CONFIGURED', async () => {
    const supplier = await makeSupplier();
    await expect(router.resolveForPreview({ tenantId: ids.tenantId, storeId: ids.storeId, supplier })).rejects.toMatchObject({ errorCode: 'ACCOUNT_NOT_CONFIGURED' });
  });
  it('绑定账号不存在 -> ACCOUNT_BINDING_UNRESOLVED', async () => {
    const supplier = await makeSupplier({ alibaba1688: { accountId: randomBytes(16).toString('hex') } });
    await expect(router.resolveForPreview({ tenantId: ids.tenantId, storeId: ids.storeId, supplier })).rejects.toMatchObject({ errorCode: 'ACCOUNT_BINDING_UNRESOLVED' });
  });
  it('账号跨租户 -> TENANT_MISMATCH', async () => {
    const other = await prisma.tenant.create({ data: { name: `Other-${suffix}`, status: 'ACTIVE' } });
    const account = await makeAccount({ tenantId: other.id, shared: true });
    const supplier = await makeSupplier({ alibaba1688: { accountId: account.id } });
    await expect(router.resolveForPreview({ tenantId: ids.tenantId, storeId: ids.storeId, supplier })).rejects.toMatchObject({ errorCode: 'TENANT_MISMATCH' });
    await prisma.integrationAccount.delete({ where: { id: account.id } });
    await prisma.supplier.delete({ where: { id: supplier.id } });
    await prisma.tenant.delete({ where: { id: other.id } });
  });
  it('账号过期 -> ACCOUNT_NOT_ACTIVE', async () => {
    const account = await makeAccount({ storeId: ids.storeId, expiresAt: new Date(Date.now() - 1000) });
    const supplier = await makeSupplier({ alibaba1688: { accountId: account.id } });
    await expect(router.resolveForPreview({ tenantId: ids.tenantId, storeId: ids.storeId, supplier })).rejects.toMatchObject({ errorCode: 'ACCOUNT_NOT_ACTIVE' });
  });
  it('租户级账号未共享 -> SUPPLIER_ACCOUNT_MISMATCH', async () => {
    const account = await makeAccount({ storeId: null, shared: false });
    const supplier = await makeSupplier({ alibaba1688: { accountId: account.id } });
    await expect(router.resolveForPreview({ tenantId: ids.tenantId, storeId: ids.storeId, supplier })).rejects.toMatchObject({ errorCode: 'SUPPLIER_ACCOUNT_MISMATCH' });
  });
  it('商店级绑定成功解析', async () => {
    const account = await makeAccount({ storeId: ids.storeId });
    const supplier = await makeSupplier();
    await prisma.alibabaSupplierAccountBinding.create({ data: { tenantId: ids.tenantId, supplierId: supplier.id, storeId: ids.storeId, integrationAccountId: account.id } });
    const route = await router.resolveForPreview({ tenantId: ids.tenantId, storeId: ids.storeId, supplier });
    expect(route.account.id).toBe(account.id);
    expect(route.storeId).toBe(ids.storeId);
  });
  it('租户级共享账号成功解析', async () => {
    const freshStore = await prisma.store.create({ data: { tenantId: ids.tenantId, platform: 'WOOCOMMERCE', externalId: `st2-${suffix}`, name: '商城2', webhookSecret: 's' } });
    const account = await makeAccount({ storeId: null, shared: true });
    const supplier = await makeSupplier({ alibaba1688: { accountId: account.id } });
    const route = await router.resolveForPreview({ tenantId: ids.tenantId, storeId: freshStore.id, supplier });
    expect(route.account.id).toBe(account.id);
  });
  it('同商店多候选 -> ACCOUNT_ROUTE_AMBIGUOUS', async () => {
    const freshStore = await prisma.store.create({ data: { tenantId: ids.tenantId, platform: 'WOOCOMMERCE', externalId: `st3-${suffix}`, name: '商城3', webhookSecret: 's' } });
    const shared = await makeAccount({ storeId: null, shared: true });
    await makeAccount({ storeId: freshStore.id });
    const supplier = await makeSupplier({ alibaba1688: { accountId: shared.id } });
    await expect(router.resolveForPreview({ tenantId: ids.tenantId, storeId: freshStore.id, supplier })).rejects.toMatchObject({ errorCode: 'ACCOUNT_ROUTE_AMBIGUOUS' });
  });
  it('快照校验成功', async () => {
    const account = await makeAccount({ storeId: ids.storeId });
    const route = await router.verifySnapshot({ tenantId: ids.tenantId, integrationAccountId: account.id, routedStoreId: ids.storeId });
    expect(route.account.id).toBe(account.id);
  });
  it('快照缺账号引用 -> ACCOUNT_BINDING_UNRESOLVED', async () => {
    await expect(router.verifySnapshot({ tenantId: ids.tenantId, integrationAccountId: null, routedStoreId: ids.storeId })).rejects.toMatchObject({ errorCode: 'ACCOUNT_BINDING_UNRESOLVED' });
  });
});

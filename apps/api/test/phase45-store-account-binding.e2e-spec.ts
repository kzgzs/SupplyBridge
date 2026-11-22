// SupplyBridge (c) 2026 www.djkz.top | 开发者: 微信 XTZDDJ / QQ 248197309 / admin@djkz.top
// REBUILT (Route B) — 依据 integrations/integrations.service.ts upsert/deleteSupplierStoreBinding/setSupplierDefaultAccount（镜像原件，第45阶段）。原文件事故清零。
// 实库验证商店级绑定增改删/账号状态与作用域守卫/供应商默认账号设置与解除/跨租户隔离。
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PrismaClient } from '@prisma/client';
import { randomBytes, scryptSync } from 'node:crypto';
import { BadRequestException, NotFoundException } from '@nestjs/common';
import { IntegrationsService } from '../src/integrations/integrations.service';

const prisma = new PrismaClient();
const suffix = `${Date.now()}-${randomBytes(2).toString('hex')}`;
const ids: Record<string, string> = {};
const service = new IntegrationsService(prisma as never, {} as never, {} as never);
let user: { sub: string; role: string; tenantId: string };
const future = () => new Date(Date.now() + 86400000);

beforeAll(async () => {
  const tenant = await prisma.tenant.create({ data: { name: `Bind45-${suffix}`, status: 'ACTIVE' } });
  ids.tenantId = tenant.id;
  const store = await prisma.store.create({ data: { tenantId: tenant.id, platform: 'WOOCOMMERCE', externalId: `st-${suffix}`, name: '商城', webhookSecret: 's' } });
  ids.storeId = store.id;
  const store2 = await prisma.store.create({ data: { tenantId: tenant.id, platform: 'WOOCOMMERCE', externalId: `st2-${suffix}`, name: '商城2', webhookSecret: 's' } });
  ids.storeId2 = store2.id;
  const supplier = await prisma.supplier.create({ data: { tenantId: tenant.id, code: `sup-${suffix}`, name: '供应商', status: 'ACTIVE' } });
  ids.supplierId = supplier.id;
  const storeAccount = await prisma.integrationAccount.create({ data: { tenantId: tenant.id, storeId: store.id, provider: 'ALIBABA_1688', encryptedCredentials: 'enc', status: 'ACTIVE', expiresAt: future() } });
  ids.storeAccountId = storeAccount.id;
  const tenantAccount = await prisma.integrationAccount.create({ data: { tenantId: tenant.id, storeId: null, provider: 'ALIBABA_1688', encryptedCredentials: 'enc', status: 'ACTIVE', sharedAcrossStores: true, expiresAt: future() } });
  ids.tenantAccountId = tenantAccount.id;
  const salt = randomBytes(8).toString('hex');
  const u = await prisma.user.create({ data: { email: `b45-${suffix}@demo.test`, name: '商家', status: 'ACTIVE', passwordHash: `scrypt$${salt}$${scryptSync('Pass123456', salt, 64).toString('hex')}` } });
  user = { sub: u.id, role: 'MERCHANT_ADMIN', tenantId: tenant.id };
  ids.userId = u.id;
});
afterAll(async () => {
  const t = ids.tenantId;
  await prisma.alibabaSupplierAccountBinding.deleteMany({ where: { tenantId: t } });
  await prisma.auditLog.deleteMany({ where: { tenantId: t } });
  await prisma.integrationAccount.deleteMany({ where: { tenantId: t } });
  await prisma.supplier.deleteMany({ where: { tenantId: t } });
  await prisma.store.deleteMany({ where: { tenantId: t } });
  await prisma.tenant.deleteMany({ where: { id: t } });
  await prisma.user.deleteMany({ where: { id: ids.userId } });
  await prisma.$disconnect();
});

describe('商店级账号绑定', () => {
  it('创建商店级绑定并审计', async () => {
    const binding = await service.upsertSupplierStoreBinding(user as never, ids.supplierId, { storeId: ids.storeId, integrationAccountId: ids.storeAccountId } as never);
    expect(binding.integrationAccountId).toBe(ids.storeAccountId);
    ids.bindingId = binding.id;
    const audit = await prisma.auditLog.findFirst({ where: { tenantId: ids.tenantId, action: 'integration.1688.supplier_store_binding_created' } });
    expect(audit).toBeTruthy();
  });
  it('再次 upsert 更新同一绑定', async () => {
    const binding = await service.upsertSupplierStoreBinding(user as never, ids.supplierId, { storeId: ids.storeId, integrationAccountId: ids.storeAccountId } as never);
    expect(binding.id).toBe(ids.bindingId);
  });
  it('商店级账号绑到他店 -> BadRequest', async () => {
    await expect(service.upsertSupplierStoreBinding(user as never, ids.supplierId, { storeId: ids.storeId2, integrationAccountId: ids.storeAccountId } as never)).rejects.toBeInstanceOf(BadRequestException);
  });
  it('删除绑定并审计', async () => {
    const res = await service.deleteSupplierStoreBinding(user as never, ids.supplierId, ids.storeId);
    expect(res.deleted).toBe(true);
  });
  it('删除不存在绑定 -> NotFound', async () => {
    await expect(service.deleteSupplierStoreBinding(user as never, ids.supplierId, ids.storeId)).rejects.toBeInstanceOf(NotFoundException);
  });
  it('设置租户级默认账号', async () => {
    const res = await service.setSupplierDefaultAccount(user as never, ids.supplierId, ids.tenantAccountId);
    expect((res.settings as { alibaba1688: { accountId: string } }).alibaba1688.accountId).toBe(ids.tenantAccountId);
  });
  it('商店级账号不能设为默认 -> BadRequest', async () => {
    await expect(service.setSupplierDefaultAccount(user as never, ids.supplierId, ids.storeAccountId)).rejects.toBeInstanceOf(BadRequestException);
  });
  it('解除默认账号', async () => {
    const res = await service.setSupplierDefaultAccount(user as never, ids.supplierId, null);
    expect((res.settings as { alibaba1688: { accountId?: string } }).alibaba1688.accountId).toBeUndefined();
  });
  it('跨租户供应商 -> NotFound', async () => {
    const other = { sub: user.sub, role: 'MERCHANT_ADMIN', tenantId: randomBytes(16).toString('hex') };
    await expect(service.upsertSupplierStoreBinding(other as never, ids.supplierId, { storeId: ids.storeId, integrationAccountId: ids.storeAccountId } as never)).rejects.toBeInstanceOf(NotFoundException);
  });
});

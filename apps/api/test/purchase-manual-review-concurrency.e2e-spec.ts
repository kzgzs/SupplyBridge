// SupplyBridge (c) 2026 www.djkz.top | 开发者: 微信 XTZDDJ / QQ 248197309 / admin@djkz.top
// REBUILT (Route B) — 依据 operations/purchase-exception.service.ts review/list/detail（镜像原件）。原文件事故清零。
// 实库验证人工复核：结论落库/AMBIGUOUS 阻塞/NOT_FOUND 可重推/非平台管理员拒绝/并发结论冲突/作用域。
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PrismaClient, Prisma } from '@prisma/client';
import { randomBytes, scryptSync } from 'node:crypto';
import { ConflictException } from '@nestjs/common';
import { PurchaseExceptionService } from '../src/operations/purchase-exception.service';

const prisma = new PrismaClient();
const D = (v: string) => new Prisma.Decimal(v);
const suffix = `${Date.now()}-${randomBytes(2).toString('hex')}`;
const ids: Record<string, string> = {};
const service = new PurchaseExceptionService(prisma as never);
let admin: { sub: string; role: string; tenantId: string };
let merchant: { sub: string; role: string; tenantId: string };
let supCounter = 0;

async function makePo(status = 'MANUAL_REVIEW') {
  const supplier = await prisma.supplier.create({ data: { tenantId: ids.tenantId, code: `sup-${suffix}-${supCounter++}`, name: '供应商' } });
  const order = await prisma.order.create({ data: { tenantId: ids.tenantId, storeId: ids.storeId, externalOrderId: `o-${suffix}-${supCounter}`, status: 'PAID' } });
  const po = await prisma.purchaseOrder.create({ data: { tenantId: ids.tenantId, orderId: order.id, supplierId: supplier.id, status: status as never, totalCost: D('70'), frozenAt: new Date() } });
  return { po, supplier };
}

beforeAll(async () => {
  const tenant = await prisma.tenant.create({ data: { name: `ManualRev-${suffix}`, status: 'ACTIVE' } });
  ids.tenantId = tenant.id;
  const store = await prisma.store.create({ data: { tenantId: tenant.id, platform: 'WOOCOMMERCE', externalId: `st-${suffix}`, name: '商城', webhookSecret: 's' } });
  ids.storeId = store.id;
  const salt = randomBytes(8).toString('hex');
  const hash = `scrypt$${salt}$${scryptSync('Pass123456', salt, 64).toString('hex')}`;
  const u1 = await prisma.user.create({ data: { email: `mr-admin-${suffix}@demo.test`, name: '平台管理员', status: 'ACTIVE', passwordHash: hash } });
  const u2 = await prisma.user.create({ data: { email: `mr-merchant-${suffix}@demo.test`, name: '商家', status: 'ACTIVE', passwordHash: hash } });
  admin = { sub: u1.id, role: 'PLATFORM_ADMIN', tenantId: tenant.id };
  merchant = { sub: u2.id, role: 'MERCHANT_ADMIN', tenantId: tenant.id };
  ids.userId = u1.id; ids.userId2 = u2.id;
});
afterAll(async () => {
  const t = ids.tenantId;
  await prisma.purchaseOrderVerification.deleteMany({ where: { tenantId: t } });
  await prisma.auditLog.deleteMany({ where: { tenantId: t } });
  await prisma.purchaseOrder.deleteMany({ where: { tenantId: t } });
  await prisma.order.deleteMany({ where: { tenantId: t } });
  await prisma.supplier.deleteMany({ where: { tenantId: t } });
  await prisma.store.deleteMany({ where: { tenantId: t } });
  await prisma.tenant.deleteMany({ where: { id: t } });
  await prisma.user.deleteMany({ where: { id: { in: [ids.userId, ids.userId2] } } });
  await prisma.$disconnect();
});

describe('采购异常人工复核', () => {
  it('NOT_FOUND 结论 -> safeToResubmit 并落核实记录', async () => {
    const { po } = await makePo();
    const updated = await service.review(admin, po.id, { result: 'NOT_FOUND', reason: '确认不存在' } as never);
    expect(updated!.verificationResult).toBe('NOT_FOUND');
    expect(updated!.safeToResubmit).toBe(true);
    const v = await prisma.purchaseOrderVerification.findFirst({ where: { purchaseOrderId: po.id, method: 'MANUAL' } });
    expect(v).toBeTruthy();
  });
  it('AMBIGUOUS 结论 -> 阻塞并要求人工', async () => {
    const { po } = await makePo();
    const updated = await service.review(admin, po.id, { result: 'AMBIGUOUS', reason: '不明确' } as never);
    expect(updated!.requiresManualVerification).toBe(true);
    expect(updated!.lastVerificationError).toBe('不明确');
  });
  it('非平台管理员复核返回 null', async () => {
    const { po } = await makePo();
    const res = await service.review(merchant, po.id, { result: 'NOT_FOUND', reason: 'x' } as never);
    expect(res).toBeNull();
  });
  it('并发不同结论 -> 冲突', async () => {
    const { po } = await makePo();
    await prisma.purchaseOrderVerification.create({ data: { tenantId: ids.tenantId, purchaseOrderId: po.id, method: 'MANUAL', result: 'ACCEPTED', actorId: admin.sub, summary: '他人结论', checkedAt: new Date(Date.now() + 60000) } });
    await expect(service.review(admin, po.id, { result: 'NOT_FOUND', reason: 'x' } as never)).rejects.toBeInstanceOf(ConflictException);
  });
  it('list 仅返回异常采购单', async () => {
    const { po } = await makePo('MANUAL_REVIEW');
    const rows = await service.list(admin, {});
    expect(rows.some((r) => r.id === po.id)).toBe(true);
  });
  it('detail 跨租户返回 null', async () => {
    const { po } = await makePo();
    const other = { sub: admin.sub, role: 'MERCHANT_ADMIN', tenantId: randomBytes(16).toString('hex') };
    const res = await service.detail(other as never, po.id);
    expect(res).toBeNull();
  });
});

// SupplyBridge (c) 2026 www.djkz.top | 开发者: 微信 XTZDDJ / QQ 248197309 / admin@djkz.top
// REBUILT (Route B) — 依据 after-sales/after-sales.service.ts submitSupplierResult/completeReplacementReceived/complete（镜像原件，第13阶段）。原文件事故清零。
// 实库验证供应商责任结果提交（PROCESSED/REJECT/ACCEPT/状态守卫）与补发收货推进售后完成。
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PrismaClient, Prisma } from '@prisma/client';
import { randomBytes, scryptSync } from 'node:crypto';
import { BadRequestException, ForbiddenException } from '@nestjs/common';
import { AfterSalesService } from '../src/after-sales/after-sales.service';

const prisma = new PrismaClient();
const D = (v: string) => new Prisma.Decimal(v);
const suffix = `${Date.now()}-${randomBytes(2).toString('hex')}`;
const ids: Record<string, string> = {};
const service = new AfterSalesService(prisma as never);
let supplierUser: { sub: string; role: string; tenantId: string; supplierId: string };
let merchant: { sub: string; role: string; tenantId: string };
let supCounter = 0;

async function makeSupplier() {
  return prisma.supplier.create({ data: { tenantId: ids.tenantId, code: `sup-${suffix}-${supCounter++}`, name: '供应商' } });
}
async function makeCase(status: string) {
  return prisma.afterSalesCase.create({ data: { tenantId: ids.tenantId, orderId: ids.orderId, type: 'RETURN', status: status as never, reason: '退货', currency: 'CNY', refundAmount: D('50'), requestedById: ids.userId } });
}
async function makeSupplierItem(caseId: string, supplierId: string) {
  const order = await prisma.order.create({ data: { tenantId: ids.tenantId, storeId: ids.storeId, externalOrderId: `po-o-${suffix}-${supCounter++}`, status: 'PAID' } });
  const po = await prisma.purchaseOrder.create({ data: { tenantId: ids.tenantId, orderId: order.id, supplierId, status: 'ACCEPTED', totalCost: D('35'), frozenAt: new Date() } });
  return prisma.afterSalesItem.create({ data: { tenantId: ids.tenantId, caseId, orderItemId: ids.orderItemId, quantity: 1, refundAmount: D('50'), responsibility: 'SUPPLIER', purchaseOrderId: po.id } });
}

beforeAll(async () => {
  const tenant = await prisma.tenant.create({ data: { name: `P13-${suffix}`, status: 'ACTIVE' } });
  ids.tenantId = tenant.id;
  const store = await prisma.store.create({ data: { tenantId: tenant.id, platform: 'WOOCOMMERCE', externalId: `st-${suffix}`, name: '商城', webhookSecret: 's' } });
  ids.storeId = store.id;
  const supplier = await makeSupplier();
  ids.supplierId = supplier.id;
  const product = await prisma.product.create({ data: { tenantId: tenant.id, storeId: store.id, externalId: `p-${suffix}`, title: '商品', skus: { create: { tenantId: tenant.id, externalSku: `sku-${suffix}` } } }, include: { skus: true } });
  const order = await prisma.order.create({ data: { tenantId: tenant.id, storeId: store.id, externalOrderId: `o-${suffix}`, status: 'PAID' } });
  ids.orderId = order.id;
  const item = await prisma.orderItem.create({ data: { tenantId: tenant.id, orderId: order.id, skuId: product.skus[0].id, quantity: 5, salePrice: D('50'), titleSnapshot: '快照', lineTotal: D('250') } });
  ids.orderItemId = item.id;
  const salt = randomBytes(8).toString('hex');
  const hash = `scrypt$${salt}$${scryptSync('Pass123456', salt, 64).toString('hex')}`;
  const u1 = await prisma.user.create({ data: { email: `p13-sup-${suffix}@demo.test`, name: '供应商', status: 'ACTIVE', passwordHash: hash } });
  const u2 = await prisma.user.create({ data: { email: `p13-mer-${suffix}@demo.test`, name: '商家', status: 'ACTIVE', passwordHash: hash } });
  supplierUser = { sub: u1.id, role: 'SUPPLIER_USER', tenantId: tenant.id, supplierId: supplier.id };
  merchant = { sub: u2.id, role: 'MERCHANT_ADMIN', tenantId: tenant.id };
  ids.userId = u1.id; ids.userId2 = u2.id;
});
afterAll(async () => {
  const t = ids.tenantId;
  await prisma.afterSalesItem.deleteMany({ where: { tenantId: t } });
  await prisma.afterSalesCase.deleteMany({ where: { tenantId: t } });
  await prisma.auditLog.deleteMany({ where: { tenantId: t } });
  await prisma.outboxTask.deleteMany({ where: { tenantId: t } });
  await prisma.purchaseOrder.deleteMany({ where: { tenantId: t } });
  await prisma.orderItem.deleteMany({ where: { tenantId: t } });
  await prisma.order.deleteMany({ where: { tenantId: t } });
  await prisma.productSku.deleteMany({ where: { tenantId: t } });
  await prisma.product.deleteMany({ where: { tenantId: t } });
  await prisma.supplier.deleteMany({ where: { tenantId: t } });
  await prisma.store.deleteMany({ where: { tenantId: t } });
  await prisma.tenant.deleteMany({ where: { id: t } });
  await prisma.user.deleteMany({ where: { id: { in: [ids.userId, ids.userId2] } } });
  await prisma.$disconnect();
});

describe('售后供应商结果与补发收货', () => {
  it('PROCESSED 全部责任事项 -> COMPLETED 并建同步任务', async () => {
    const c = await makeCase('AWAITING_SUPPLIER');
    await makeSupplierItem(c.id, ids.supplierId);
    const res = await service.submitSupplierResult(supplierUser as never, c.id, { outcome: 'PROCESSED', note: '已处理' } as never);
    expect(res.status).toBe('COMPLETED');
    const task = await prisma.outboxTask.findFirst({ where: { tenantId: ids.tenantId, topic: 'woocommerce.after_sales.updated', idempotencyKey: `${c.id}:completed` } });
    expect(task).toBeTruthy();
  });
  it('REJECT_RESPONSIBILITY -> MANUAL_REVIEW', async () => {
    const c = await makeCase('AWAITING_SUPPLIER');
    await makeSupplierItem(c.id, ids.supplierId);
    const res = await service.submitSupplierResult(supplierUser as never, c.id, { outcome: 'REJECT_RESPONSIBILITY' } as never);
    expect(res.status).toBe('MANUAL_REVIEW');
  });
  it('非 AWAITING_SUPPLIER 提交 -> BadRequest', async () => {
    const c = await makeCase('REQUESTED');
    await makeSupplierItem(c.id, ids.supplierId);
    await expect(service.submitSupplierResult(supplierUser as never, c.id, { outcome: 'PROCESSED' } as never)).rejects.toBeInstanceOf(BadRequestException);
  });
  it('非供应商用户列表 -> Forbidden', async () => {
    await expect(service.supplierList(merchant as never)).rejects.toBeInstanceOf(ForbiddenException);
  });
  it('补发采购单全部 RECEIVED -> 售后 COMPLETED', async () => {
    const c = await makeCase('AWAITING_REPLACEMENT');
    const supplier = await makeSupplier();
    const order = await prisma.order.create({ data: { tenantId: ids.tenantId, storeId: ids.storeId, externalOrderId: `rep-o-${suffix}-${supCounter++}`, status: 'PROCESSING' } });
    const po = await prisma.purchaseOrder.create({ data: { tenantId: ids.tenantId, orderId: order.id, supplierId: supplier.id, status: 'RECEIVED', totalCost: D('35'), frozenAt: new Date(), isReplacement: true, afterSalesCaseId: c.id } });
    await prisma.$transaction((tx) => service.completeReplacementReceived(tx, ids.userId, po.id));
    const refreshed = await prisma.afterSalesCase.findUnique({ where: { id: c.id } });
    expect(refreshed!.status).toBe('COMPLETED');
  });
  it('补发未全部收货 -> 保持 AWAITING_REPLACEMENT', async () => {
    const c = await makeCase('AWAITING_REPLACEMENT');
    const supplier = await makeSupplier();
    const order = await prisma.order.create({ data: { tenantId: ids.tenantId, storeId: ids.storeId, externalOrderId: `rep2-o-${suffix}-${supCounter++}`, status: 'PROCESSING' } });
    const po = await prisma.purchaseOrder.create({ data: { tenantId: ids.tenantId, orderId: order.id, supplierId: supplier.id, status: 'SHIPPED', totalCost: D('35'), frozenAt: new Date(), isReplacement: true, afterSalesCaseId: c.id } });
    await prisma.$transaction((tx) => service.completeReplacementReceived(tx, ids.userId, po.id));
    expect((await prisma.afterSalesCase.findUnique({ where: { id: c.id } }))!.status).toBe('AWAITING_REPLACEMENT');
  });
  it('AWAITING_SUPPLIER 状态不能直接完成', async () => {
    const c = await makeCase('AWAITING_SUPPLIER');
    await expect(service.complete(merchant as never, c.id)).rejects.toBeInstanceOf(BadRequestException);
  });
});

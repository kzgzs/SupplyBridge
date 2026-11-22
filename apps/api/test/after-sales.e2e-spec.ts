// SupplyBridge (c) 2026 www.djkz.top | 开发者: 微信 XTZDDJ / QQ 248197309 / admin@djkz.top
// REBUILT (Route B) — 依据 after-sales/after-sales.service.ts（镜像原件）。原文件事故清零。
// 实库验证售后创建校验、审核分流（退款/退货/换货/供应商责任）、退货收货、物流登记与 WooCommerce 同步/补发任务幂等。
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PrismaClient, Prisma } from '@prisma/client';
import { BadRequestException, NotFoundException } from '@nestjs/common';
import { randomBytes, scryptSync } from 'node:crypto';
import { AfterSalesService } from '../src/after-sales/after-sales.service';

const prisma = new PrismaClient();
const D = (v: string) => new Prisma.Decimal(v);
const suffix = `${Date.now()}-${randomBytes(2).toString('hex')}`;
const svc = new AfterSalesService(prisma as never);
const ids: Record<string, string> = {};
const merchant = () => ({ sub: ids.userId, role: 'MERCHANT_ADMIN', tenantId: ids.tenantId }) as never;

beforeAll(async () => {
  const tenant = await prisma.tenant.create({ data: { name: `AfterSales-${suffix}`, status: 'ACTIVE' } });
  ids.tenantId = tenant.id;
  const store = await prisma.store.create({ data: { tenantId: tenant.id, platform: 'WOOCOMMERCE', externalId: `st-${suffix}`, name: '商城', webhookSecret: 's' } });
  const supplier = await prisma.supplier.create({ data: { tenantId: tenant.id, code: `sup-${suffix}`, name: '供应商' } });
  const sp = await prisma.supplierProduct.create({ data: { tenantId: tenant.id, supplierId: supplier.id, externalProductId: `sp-${suffix}`, title: '供货', costPrice: D('35'), currency: 'CNY' } });
  const product = await prisma.product.create({ data: { tenantId: tenant.id, storeId: store.id, externalId: `p-${suffix}`, title: '商品', skus: { create: { tenantId: tenant.id, externalSku: `sku-${suffix}` } } }, include: { skus: true } });
  ids.skuId = product.skus[0].id;
  const order = await prisma.order.create({ data: { tenantId: tenant.id, storeId: store.id, externalOrderId: `o-${suffix}`, status: 'PAID' } });
  ids.orderId = order.id;
  const item = await prisma.orderItem.create({ data: { tenantId: tenant.id, orderId: order.id, skuId: ids.skuId, quantity: 100, salePrice: D('50'), titleSnapshot: '快照', lineTotal: D('5000') } });
  ids.orderItemId = item.id;
  const po = await prisma.purchaseOrder.create({ data: { tenantId: tenant.id, orderId: order.id, supplierId: supplier.id, status: 'ACCEPTED', totalCost: D('3500'), frozenAt: new Date() } });
  await prisma.purchaseOrderItem.create({ data: { tenantId: tenant.id, purchaseOrderId: po.id, orderItemId: item.id, supplierProductId: sp.id, quantity: 100, costPrice: D('35'), currency: 'CNY', lineCost: D('3500') } });
  const salt = randomBytes(8).toString('hex');
  const user = await prisma.user.create({ data: { email: `as-${suffix}@demo.test`, name: '商家', status: 'ACTIVE', passwordHash: `scrypt$${salt}$${scryptSync('Pass123456', salt, 64).toString('hex')}` } });
  ids.userId = user.id;
});
afterAll(async () => {
  const t = ids.tenantId;
  await prisma.afterSalesShipment.deleteMany({ where: { tenantId: t } });
  await prisma.afterSalesItem.deleteMany({ where: { tenantId: t } });
  await prisma.afterSalesCase.deleteMany({ where: { tenantId: t } });
  await prisma.auditLog.deleteMany({ where: { tenantId: t } });
  await prisma.outboxTask.deleteMany({ where: { tenantId: t } });
  await prisma.purchaseOrderItem.deleteMany({ where: { tenantId: t } });
  await prisma.purchaseOrder.deleteMany({ where: { tenantId: t } });
  await prisma.orderItem.deleteMany({ where: { tenantId: t } });
  await prisma.order.deleteMany({ where: { tenantId: t } });
  await prisma.productSku.deleteMany({ where: { tenantId: t } });
  await prisma.product.deleteMany({ where: { tenantId: t } });
  await prisma.supplierProduct.deleteMany({ where: { tenantId: t } });
  await prisma.supplier.deleteMany({ where: { tenantId: t } });
  await prisma.store.deleteMany({ where: { tenantId: t } });
  await prisma.tenant.deleteMany({ where: { id: t } });
  await prisma.user.deleteMany({ where: { id: ids.userId } });
  await prisma.$disconnect();
});

const createDto = (type: string, extra: Record<string, unknown> = {}) => ({
  orderId: ids.orderId, type, reason: '质量问题', items: [{ orderItemId: ids.orderItemId, quantity: 1 }], ...extra,
});

describe('售后创建校验', () => {
  it('创建退款售后单 -> REQUESTED 并计算退款额', async () => {
    const record = await svc.create(merchant(), createDto('REFUND') as never);
    expect(record.status).toBe('REQUESTED');
    expect(record.type).toBe('REFUND');
    expect(Number(record.refundAmount)).toBe(50);
  });
  it('空明细拒绝', async () => {
    await expect(svc.create(merchant(), { orderId: ids.orderId, type: 'REFUND', reason: 'x', items: [] } as never)).rejects.toBeInstanceOf(BadRequestException);
  });
  it('空原因拒绝', async () => {
    await expect(svc.create(merchant(), createDto('REFUND', { reason: '  ' }) as never)).rejects.toBeInstanceOf(BadRequestException);
  });
  it('明细不属于订单拒绝', async () => {
    await expect(svc.create(merchant(), createDto('REFUND', { items: [{ orderItemId: '00000000-0000-0000-0000-000000000000', quantity: 1 }] }) as never)).rejects.toBeInstanceOf(BadRequestException);
  });
  it('数量超订单商品拒绝', async () => {
    await expect(svc.create(merchant(), createDto('REFUND', { items: [{ orderItemId: ids.orderItemId, quantity: 1000 }] }) as never)).rejects.toBeInstanceOf(BadRequestException);
  });
  it('退款金额超剩余可退拒绝', async () => {
    await expect(svc.create(merchant(), createDto('REFUND', { items: [{ orderItemId: ids.orderItemId, quantity: 1, refundAmount: 99999 }] }) as never)).rejects.toBeInstanceOf(BadRequestException);
  });
  it('跨租户订单 NotFound', async () => {
    await expect(svc.create({ sub: ids.userId, role: 'MERCHANT_ADMIN', tenantId: '00000000-0000-0000-0000-000000000000' } as never, createDto('REFUND') as never)).rejects.toBeInstanceOf(NotFoundException);
  });
});

describe('售后审核与履约', () => {
  it('退款单审核通过 -> APPROVED 并生成同步任务', async () => {
    const record = await svc.create(merchant(), createDto('REFUND') as never);
    const reviewed = await svc.review(merchant(), record.id, { decision: 'APPROVE' } as never);
    expect(reviewed.status).toBe('APPROVED');
    const task = await prisma.outboxTask.findFirst({ where: { tenantId: ids.tenantId, topic: 'woocommerce.after_sales.updated', idempotencyKey: `${record.id}:reviewed` } });
    expect(task).toBeTruthy();
  });
  it('审核拒绝 -> REJECTED', async () => {
    const record = await svc.create(merchant(), createDto('REFUND') as never);
    const reviewed = await svc.review(merchant(), record.id, { decision: 'REJECT', note: '不符合' } as never);
    expect(reviewed.status).toBe('REJECTED');
  });
  it('供应商责任审核通过 -> AWAITING_SUPPLIER', async () => {
    const record = await svc.create(merchant(), createDto('REFUND', { items: [{ orderItemId: ids.orderItemId, quantity: 1, responsibility: 'SUPPLIER' }] }) as never);
    const reviewed = await svc.review(merchant(), record.id, { decision: 'APPROVE' } as never);
    expect(reviewed.status).toBe('AWAITING_SUPPLIER');
  });
  it('非 REQUESTED 审核拒绝', async () => {
    const record = await svc.create(merchant(), createDto('REFUND') as never);
    await svc.review(merchant(), record.id, { decision: 'REJECT' } as never);
    await expect(svc.review(merchant(), record.id, { decision: 'APPROVE' } as never)).rejects.toBeInstanceOf(BadRequestException);
  });
  it('退货单审核 -> AWAITING_RETURN，收货 -> COMPLETED', async () => {
    const record = await svc.create(merchant(), createDto('RETURN') as never);
    const reviewed = await svc.review(merchant(), record.id, { decision: 'APPROVE' } as never);
    expect(reviewed.status).toBe('AWAITING_RETURN');
    await svc.addShipment(merchant(), record.id, { carrier: '顺丰', trackingNumber: `RT-${suffix}` } as never);
    const received = await svc.receiveReturn(merchant(), record.id);
    expect(received.status).toBe('COMPLETED');
  });
  it('换货单收货 -> AWAITING_REPLACEMENT 并生成补发任务', async () => {
    const record = await svc.create(merchant(), createDto('EXCHANGE') as never);
    await svc.review(merchant(), record.id, { decision: 'APPROVE' } as never);
    const received = await svc.receiveReturn(merchant(), record.id);
    expect(received.status).toBe('AWAITING_REPLACEMENT');
    const task = await prisma.outboxTask.findFirst({ where: { tenantId: ids.tenantId, topic: 'after_sales.replacement_required', idempotencyKey: `${record.id}:replacement-required` } });
    expect(task).toBeTruthy();
  });
  it('非 AWAITING_RETURN 收货拒绝', async () => {
    const record = await svc.create(merchant(), createDto('REFUND') as never);
    await expect(svc.receiveReturn(merchant(), record.id)).rejects.toBeInstanceOf(BadRequestException);
  });
});

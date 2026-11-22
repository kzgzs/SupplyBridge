// SupplyBridge (c) 2026 www.djkz.top | 开发者: 微信 XTZDDJ / QQ 248197309 / admin@djkz.top
// REBUILT (Route B) — 依据 inventory/inventory-reservation.service.ts（镜像原件，第6阶段）。原文件事故清零。
// 事务级实库验证本地库存预留：可用量扣减、幂等、不足失败关闭、确认/释放/过期/提交标记。
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PrismaClient, Prisma } from '@prisma/client';
import { BadRequestException } from '@nestjs/common';
import { randomBytes } from 'node:crypto';
import { InventoryReservationService } from '../src/inventory/inventory-reservation.service';

const prisma = new PrismaClient();
const D = (v: string) => new Prisma.Decimal(v);
const suffix = `${Date.now()}-${randomBytes(2).toString('hex')}`;
const svc = new InventoryReservationService();
const ids: Record<string, string> = {};

beforeAll(async () => {
  const tenant = await prisma.tenant.create({ data: { name: `InvRes-${suffix}`, status: 'ACTIVE' } });
  ids.tenantId = tenant.id;
  const store = await prisma.store.create({ data: { tenantId: tenant.id, platform: 'WOOCOMMERCE', externalId: `store-${suffix}`, name: '商城', webhookSecret: 's' } });
  const supplier = await prisma.supplier.create({ data: { tenantId: tenant.id, code: `sup-${suffix}`, name: '供应商' } });
  ids.supplierId = supplier.id;
  const sp = await prisma.supplierProduct.create({ data: { tenantId: tenant.id, supplierId: supplier.id, externalProductId: `sp-${suffix}`, title: '供货商品', costPrice: D('35.0000'), currency: 'CNY' } });
  ids.supplierProductId = sp.id;
  const product = await prisma.product.create({ data: { tenantId: tenant.id, storeId: store.id, externalId: `p-${suffix}`, title: '商品', skus: { create: { tenantId: tenant.id, externalSku: `sku-${suffix}` } } }, include: { skus: true } });
  ids.skuId = product.skus[0].id;
  await prisma.inventorySnapshot.create({ data: { tenantId: tenant.id, supplierProductId: sp.id, quantity: 20, trustStatus: 'TRUSTED', source: 'mock', observedAt: new Date() } });
  const order = await prisma.order.create({ data: { tenantId: tenant.id, storeId: store.id, externalOrderId: `o-${suffix}`, status: 'PAID' } });
  ids.orderId = order.id;
  const item = await prisma.orderItem.create({ data: { tenantId: tenant.id, orderId: order.id, skuId: ids.skuId, quantity: 5, salePrice: D('50.0000'), titleSnapshot: '商品快照', lineTotal: D('250.0000') } });
  ids.orderItemId = item.id;
  const item2 = await prisma.orderItem.create({ data: { tenantId: tenant.id, orderId: order.id, skuId: ids.skuId, quantity: 4, salePrice: D('50.0000'), titleSnapshot: '商品快照2', lineTotal: D('200.0000') } });
  ids.orderItemId2 = item2.id;
  const po = await prisma.purchaseOrder.create({ data: { tenantId: tenant.id, orderId: order.id, supplierId: supplier.id, status: 'PENDING_ACCEPTANCE', totalCost: D('175.0000'), frozenAt: new Date() } });
  ids.purchaseOrderId = po.id;
});

afterAll(async () => {
  const t = ids.tenantId;
  await prisma.inventoryMovement.deleteMany({ where: { tenantId: t } });
  await prisma.inventoryReservation.deleteMany({ where: { tenantId: t } });
  await prisma.purchaseOrder.deleteMany({ where: { tenantId: t } });
  await prisma.orderItem.deleteMany({ where: { tenantId: t } });
  await prisma.order.deleteMany({ where: { tenantId: t } });
  await prisma.inventorySnapshot.deleteMany({ where: { tenantId: t } });
  await prisma.productMapping.deleteMany({ where: { tenantId: t } });
  await prisma.productSku.deleteMany({ where: { tenantId: t } });
  await prisma.product.deleteMany({ where: { tenantId: t } });
  await prisma.supplierProduct.deleteMany({ where: { tenantId: t } });
  await prisma.supplier.deleteMany({ where: { tenantId: t } });
  await prisma.store.deleteMany({ where: { tenantId: t } });
  await prisma.tenant.deleteMany({ where: { id: t } });
  await prisma.$disconnect();
});

const baseReserve = (key: string, quantity = 5) => ({
  tenantId: ids.tenantId, supplierProductId: ids.supplierProductId, skuId: ids.skuId,
  orderId: ids.orderId, orderItemId: ids.orderItemId, quantity, idempotencyKey: key,
});

describe('第6阶段 本地库存预留', () => {
  it('初始可用量等于快照库存', async () => {
    const available = await prisma.$transaction((tx) => svc.availableQuantity(tx, ids.tenantId, ids.supplierProductId));
    expect(available).toBe(20);
  });

  it('预留扣减可用量并生成 RESERVE 流水', async () => {
    const reservation = await prisma.$transaction((tx) => svc.reserve(tx, baseReserve(`r1-${suffix}`)));
    expect(reservation.status).toBe('PENDING');
    expect(reservation.quantity).toBe(5);
    const available = await prisma.$transaction((tx) => svc.availableQuantity(tx, ids.tenantId, ids.supplierProductId));
    expect(available).toBe(15);
    const movement = await prisma.inventoryMovement.findFirst({ where: { tenantId: ids.tenantId, reservationId: reservation.id, type: 'RESERVE' } });
    expect(movement!.quantity).toBe(5);
  });

  it('相同幂等键预留返回既有记录不重复扣减', async () => {
    const key = `idem-${suffix}`;
    const first = await prisma.$transaction((tx) => svc.reserve(tx, baseReserve(key, 3)));
    const second = await prisma.$transaction((tx) => svc.reserve(tx, baseReserve(key, 3)));
    expect(second.id).toBe(first.id);
    const count = await prisma.inventoryReservation.count({ where: { tenantId: ids.tenantId, idempotencyKey: key } });
    expect(count).toBe(1);
  });

  it('可分配库存不足失败关闭', async () => {
    await expect(prisma.$transaction((tx) => svc.reserve(tx, baseReserve(`big-${suffix}`, 1000)))).rejects.toBeInstanceOf(BadRequestException);
  });

  it('无库存快照不能预留', async () => {
    const sp2 = await prisma.supplierProduct.create({ data: { tenantId: ids.tenantId, supplierId: ids.supplierId, externalProductId: `sp2-${suffix}`, title: '无快照', costPrice: D('1'), currency: 'CNY' } });
    await expect(prisma.$transaction((tx) => svc.reserve(tx, { ...baseReserve(`nosnap-${suffix}`), supplierProductId: sp2.id }))).rejects.toBeInstanceOf(BadRequestException);
  });

  it('链接采购单后确认 -> CONFIRMED，释放 -> RELEASED 且可用量恢复', async () => {
    const key = `po-link-${suffix}`;
    const reservation = await prisma.$transaction((tx) => svc.reserve(tx, { ...baseReserve(key, 4), orderItemId: ids.orderItemId2 }));
    await prisma.$transaction((tx) => svc.linkToPurchaseOrder(tx, { tenantId: ids.tenantId, orderId: ids.orderId, purchaseOrderId: ids.purchaseOrderId, orderItemIds: [ids.orderItemId2] }));
    const confirmed = await prisma.$transaction((tx) => svc.confirmForPurchaseOrder(tx, { tenantId: ids.tenantId, purchaseOrderId: ids.purchaseOrderId, reason: '供应商受理', idempotencyKey: `${key}:confirm` }));
    expect(confirmed).toBeGreaterThanOrEqual(1);
    const afterConfirm = await prisma.inventoryReservation.findUnique({ where: { id: reservation.id } });
    expect(afterConfirm!.status).toBe('CONFIRMED');
    const released = await prisma.$transaction((tx) => svc.releaseForPurchaseOrder(tx, { tenantId: ids.tenantId, purchaseOrderId: ids.purchaseOrderId, reason: '取消', idempotencyKey: `${key}:release` }));
    expect(released).toBeGreaterThanOrEqual(4);
    const afterRelease = await prisma.inventoryReservation.findUnique({ where: { id: reservation.id } });
    expect(afterRelease!.status).toBe('RELEASED');
  });

  it('未提交的 PENDING 预留可过期，已提交不可过期', async () => {
    const r = await prisma.$transaction((tx) => svc.reserve(tx, baseReserve(`exp-${suffix}`, 2)));
    const ok = await prisma.$transaction((tx) => svc.expire(tx, { tenantId: ids.tenantId, reservationId: r.id, reason: '超时', idempotencyKey: `exp-${suffix}:m` }));
    expect(ok).toBe(true);
    const r2 = await prisma.$transaction((tx) => svc.reserve(tx, baseReserve(`exp2-${suffix}`, 2)));
    await prisma.inventoryReservation.update({ where: { id: r2.id }, data: { submittedAt: new Date(), purchaseOrderId: ids.purchaseOrderId } });
    const blocked = await prisma.$transaction((tx) => svc.expire(tx, { tenantId: ids.tenantId, reservationId: r2.id, reason: '超时', idempotencyKey: `exp2-${suffix}:m` }));
    expect(blocked).toBe(false);
  });
});

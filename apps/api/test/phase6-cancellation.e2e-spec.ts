// SupplyBridge (c) 2026 www.djkz.top | 开发者: 微信 XTZDDJ / QQ 248197309 / admin@djkz.top
// REBUILT (Route B) — 依据 orders/orders.service.ts cancel/listManualExceptions（镜像原件，第6阶段）。原文件事故清零。
// 桩供应商连接器 + 实库验证订单取消各分支：权限/幂等/退款拒绝/发货阻止/拒绝透传/本地取消停任务/在途核实/供应商取消任务。
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PrismaClient, Prisma } from '@prisma/client';
import { BadRequestException, ForbiddenException, NotFoundException } from '@nestjs/common';
import { randomBytes, randomUUID, scryptSync } from 'node:crypto';
import { OrdersService } from '../src/orders/orders.service';
import { FulfillmentStateService } from '../src/fulfillment/state-machine';
import { InventoryReservationService } from '../src/inventory/inventory-reservation.service';

const prisma = new PrismaClient();
const D = (v: string) => new Prisma.Decimal(v);
const suffix = `${Date.now()}-${randomBytes(2).toString('hex')}`;
const supplierConnector = {
  describeCapabilities: () => ({ cancelPurchaseOrder: { status: 'supported' } }),
  supportsCancel: async () => true,
  cancelPurchaseOrder: async () => ({ status: 'supported', data: {} }),
} as never;
const svc = new OrdersService(prisma as never, supplierConnector, new FulfillmentStateService(), new InventoryReservationService());
const ids: Record<string, string> = {};
const merchant = () => ({ sub: ids.userId, role: 'MERCHANT_ADMIN', tenantId: ids.tenantId }) as never;
let supCounter = 0;

async function makeOrder(orderStatus: string, poStatus: string, opts: { supplierOrderNumber?: string | null } = {}) {
  const supplier = await prisma.supplier.create({ data: { tenantId: ids.tenantId, code: `sup-${suffix}-${supCounter++}`, name: '供应商' } });
  const order = await prisma.order.create({ data: { tenantId: ids.tenantId, storeId: ids.storeId, externalOrderId: `o-${suffix}-${supCounter}`, status: orderStatus as never } });
  const po = await prisma.purchaseOrder.create({ data: { tenantId: ids.tenantId, orderId: order.id, supplierId: supplier.id, status: poStatus as never, totalCost: D('70'), frozenAt: new Date(), supplierOrderNumber: opts.supplierOrderNumber ?? null } });
  return { order, po };
}

beforeAll(async () => {
  const tenant = await prisma.tenant.create({ data: { name: `Cancel-${suffix}`, status: 'ACTIVE' } });
  ids.tenantId = tenant.id;
  const store = await prisma.store.create({ data: { tenantId: tenant.id, platform: 'WOOCOMMERCE', externalId: `st-${suffix}`, name: '商城', webhookSecret: 's' } });
  ids.storeId = store.id;
  const salt = randomBytes(8).toString('hex');
  const user = await prisma.user.create({ data: { email: `cancel-${suffix}@demo.test`, name: '商家', status: 'ACTIVE', passwordHash: `scrypt$${salt}$${scryptSync('Pass123456', salt, 64).toString('hex')}` } });
  ids.userId = user.id;
});
afterAll(async () => {
  const t = ids.tenantId;
  await prisma.auditLog.deleteMany({ where: { tenantId: t } });
  await prisma.inventoryMovement.deleteMany({ where: { tenantId: t } });
  await prisma.inventoryReservation.deleteMany({ where: { tenantId: t } });
  await prisma.outboxTask.deleteMany({ where: { tenantId: t } });
  await prisma.purchaseOrder.deleteMany({ where: { tenantId: t } });
  await prisma.order.deleteMany({ where: { tenantId: t } });
  await prisma.supplier.deleteMany({ where: { tenantId: t } });
  await prisma.store.deleteMany({ where: { tenantId: t } });
  await prisma.tenant.deleteMany({ where: { id: t } });
  await prisma.user.deleteMany({ where: { id: ids.userId } });
  await prisma.$disconnect();
});

describe('第6阶段 订单取消', () => {
  it('供应商用户禁止取消订单', async () => {
    const { order } = await makeOrder('PAID', 'PENDING_ACCEPTANCE');
    await expect(svc.cancel({ sub: 'u', role: 'SUPPLIER_USER', tenantId: ids.tenantId, supplierId: 'x' } as never, order.id, {})).rejects.toBeInstanceOf(ForbiddenException);
  });
  it('跨租户订单 NotFound', async () => {
    const { order } = await makeOrder('PAID', 'PENDING_ACCEPTANCE');
    await expect(svc.cancel({ sub: 'u', role: 'MERCHANT_ADMIN', tenantId: randomUUID() } as never, order.id, {})).rejects.toBeInstanceOf(NotFoundException);
  });
  it('已退款订单拒绝普通取消', async () => {
    const { order } = await makeOrder('REFUNDED', 'REJECTED');
    await expect(svc.cancel(merchant(), order.id, {})).rejects.toBeInstanceOf(BadRequestException);
  });
  it('已取消订单幂等返回', async () => {
    const { order } = await makeOrder('CANCELLED', 'CANCELLED');
    const result = await svc.cancel(merchant(), order.id, {});
    expect(result.idempotent).toBe(true);
    expect(result.status).toBe('CANCELLED');
  });
  it('已发货采购单阻止自动取消', async () => {
    const { order, po } = await makeOrder('PROCESSING', 'SHIPPED', { supplierOrderNumber: `SN-${suffix}` });
    const result = await svc.cancel(merchant(), order.id, {});
    expect(result.purchaseOrders.find((p) => p.purchaseOrderId === po.id)!.action).toBe('BLOCKED_SHIPPED');
  });
  it('已拒绝采购单透传 REJECTED', async () => {
    const { order, po } = await makeOrder('PROCESSING', 'REJECTED');
    const result = await svc.cancel(merchant(), order.id, {});
    expect(result.purchaseOrders.find((p) => p.purchaseOrderId === po.id)!.action).toBe('REJECTED');
  });
  it('无外部单号且无创建任务 -> 本地取消', async () => {
    const { order, po } = await makeOrder('PROCESSING', 'PENDING_ACCEPTANCE');
    const result = await svc.cancel(merchant(), order.id, { reason: '商家取消' });
    expect(result.purchaseOrders.find((p) => p.purchaseOrderId === po.id)!.action).toBe('CANCELLED');
    const refreshed = await prisma.purchaseOrder.findUnique({ where: { id: po.id } });
    expect(refreshed!.status).toBe('CANCELLED');
  });
  it('无外部单号且 PENDING 创建任务 -> 任务终止 DEAD 并取消采购单', async () => {
    const { order, po } = await makeOrder('PROCESSING', 'PENDING_ACCEPTANCE');
    const task = await prisma.outboxTask.create({ data: { tenantId: ids.tenantId, topic: 'supplier.purchase_order.created', idempotencyKey: po.id, payload: {}, status: 'PENDING' } });
    const result = await svc.cancel(merchant(), order.id, {});
    expect(result.purchaseOrders.find((p) => p.purchaseOrderId === po.id)!.action).toBe('CANCELLED');
    const stopped = await prisma.outboxTask.findUnique({ where: { id: task.id } });
    expect(stopped!.status).toBe('DEAD');
  });
  it('创建请求在途（结果不明确）-> IN_FLIGHT 并保留预留', async () => {
    const { order, po } = await makeOrder('PROCESSING', 'PENDING_ACCEPTANCE');
    await prisma.outboxTask.create({ data: { tenantId: ids.tenantId, topic: 'supplier.purchase_order.created', idempotencyKey: po.id, payload: {}, status: 'ENQUEUED', externalCallStartedAt: new Date(), externalCallCompletedAt: null, leaseExpiresAt: new Date(Date.now() + 60000) } });
    const result = await svc.cancel(merchant(), order.id, {});
    expect(result.purchaseOrders.find((p) => p.purchaseOrderId === po.id)!.action).toBe('IN_FLIGHT');
    const audit = await prisma.auditLog.findFirst({ where: { tenantId: ids.tenantId, targetId: po.id, action: 'purchase_order.creation_in_flight' } });
    expect(audit).toBeTruthy();
  });
  it('有外部单号且支持取消 -> 创建供应商取消任务 CANCELLATION_PENDING', async () => {
    const { order, po } = await makeOrder('PROCESSING', 'ACCEPTED', { supplierOrderNumber: `SN-${suffix}-acc` });
    const result = await svc.cancel(merchant(), order.id, {});
    expect(result.purchaseOrders.find((p) => p.purchaseOrderId === po.id)!.action).toBe('CANCELLATION_PENDING');
    const cancelTask = await prisma.outboxTask.findFirst({ where: { tenantId: ids.tenantId, topic: 'supplier.purchase_order.cancel', idempotencyKey: po.id } });
    expect(cancelTask).toBeTruthy();
  });
  it('listManualExceptions 返回人工审计与死信任务', async () => {
    const result = await svc.listManualExceptions(merchant());
    expect(result).toHaveProperty('auditLogs');
    expect(result).toHaveProperty('deadTasks');
    expect(result.deadTasks.length).toBeGreaterThanOrEqual(1);
  });
});

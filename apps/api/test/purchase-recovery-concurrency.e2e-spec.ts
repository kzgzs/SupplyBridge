// SupplyBridge (c) 2026 www.djkz.top | 开发者: 微信 XTZDDJ / QQ 248197309 / admin@djkz.top
// REBUILT (Route B) — 依据 procurement/purchase-verification.service.ts resubmit/lock（镜像原件）。原文件事故清零。
// 实库 + 桩 redis(NX 语义) 验证安全重推：建任务/幂等/订单取消守卫/非 NOT_FOUND 守卫/复核 AMBIGUOUS 阻止/锁并发冲突。
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PrismaClient, Prisma } from '@prisma/client';
import { createHash, randomBytes, scryptSync } from 'node:crypto';
import { ConflictException } from '@nestjs/common';
import { PurchaseVerificationService } from '../src/procurement/purchase-verification.service';
import { FulfillmentStateService } from '../src/fulfillment/state-machine';
import { InventoryReservationService } from '../src/inventory/inventory-reservation.service';
import { InventoryAlertService } from '../src/inventory/inventory-alert.service';

const prisma = new PrismaClient();
const D = (v: string) => new Prisma.Decimal(v);
const suffix = `${Date.now()}-${randomBytes(2).toString('hex')}`;
const ids: Record<string, string> = {};
let existence: unknown = { status: 'supported', data: { exists: false, checkedAt: new Date().toISOString() } };
const connector = { describeCapabilities: () => ({ purchaseOrderExists: { status: 'supported' }, getPurchaseOrderStatus: { status: 'supported' } }), purchaseOrderExists: async () => existence, getPurchaseOrderStatus: async () => ({ status: 'supported', data: { supplierOrderNumber: 'S', status: 'RECEIVED' } }) } as never;
const lockStore = new Map<string, string>();
const redis = { client: { set: async (key: string, _v: string, _px: string, _ms: number, nx: string) => { if (nx === 'NX' && lockStore.has(key)) return null; lockStore.set(key, '1'); return 'OK'; }, del: async (key: string) => { lockStore.delete(key); } } } as never;
const service = new PurchaseVerificationService(prisma as never, connector, new FulfillmentStateService(), redis, new InventoryReservationService(), new InventoryAlertService(prisma as never));
let user: { sub: string; role: string; tenantId: string };
let supCounter = 0;

async function makePo(status: string, orderStatus = 'PAID', verificationResult?: string, safeToResubmit = false) {
  const supplier = await prisma.supplier.create({ data: { tenantId: ids.tenantId, code: `sup-${suffix}-${supCounter++}`, name: '供应商' } });
  const order = await prisma.order.create({ data: { tenantId: ids.tenantId, storeId: ids.storeId, externalOrderId: `o-${suffix}-${supCounter}`, status: orderStatus as never } });
  return prisma.purchaseOrder.create({ data: { tenantId: ids.tenantId, orderId: order.id, supplierId: supplier.id, status: status as never, totalCost: D('70'), frozenAt: new Date(), verificationResult: verificationResult as never, safeToResubmit } });
}

beforeAll(async () => {
  const tenant = await prisma.tenant.create({ data: { name: `RecCon-${suffix}`, status: 'ACTIVE' } });
  ids.tenantId = tenant.id;
  const store = await prisma.store.create({ data: { tenantId: tenant.id, platform: 'WOOCOMMERCE', externalId: `st-${suffix}`, name: '商城', webhookSecret: 's' } });
  ids.storeId = store.id;
  const salt = randomBytes(8).toString('hex');
  const u = await prisma.user.create({ data: { email: `prc-${suffix}@demo.test`, name: '管理员', status: 'ACTIVE', passwordHash: `scrypt$${salt}$${scryptSync('Pass123456', salt, 64).toString('hex')}` } });
  user = { sub: u.id, role: 'MERCHANT_ADMIN', tenantId: tenant.id };
  ids.userId = u.id;
});
afterAll(async () => {
  const t = ids.tenantId;
  await prisma.purchaseOrderVerification.deleteMany({ where: { tenantId: t } });
  await prisma.inventoryAlert.deleteMany({ where: { tenantId: t } });
  await prisma.auditLog.deleteMany({ where: { tenantId: t } });
  await prisma.outboxTask.deleteMany({ where: { tenantId: t } });
  await prisma.purchaseOrder.deleteMany({ where: { tenantId: t } });
  await prisma.order.deleteMany({ where: { tenantId: t } });
  await prisma.supplier.deleteMany({ where: { tenantId: t } });
  await prisma.store.deleteMany({ where: { tenantId: t } });
  await prisma.tenant.deleteMany({ where: { id: t } });
  await prisma.user.deleteMany({ where: { id: ids.userId } });
  await prisma.$disconnect();
});

describe('采购安全重推与并发锁', () => {
  it('NOT_FOUND + safeToResubmit -> 建立重推任务', async () => {
    existence = { status: 'supported', data: { exists: false, checkedAt: new Date().toISOString() } };
    const po = await makePo('FAILED', 'PAID', 'NOT_FOUND', true);
    const task = await service.resubmit(user, po.id, { reason: '恢复' } as never);
    expect(task.topic).toBe('supplier.purchase_order.created');
    expect(task.idempotencyKey).toBe(po.id);
    expect(task.status).toBe('PENDING');
  });
  it('已有活跃任务 -> 幂等返回', async () => {
    existence = { status: 'supported', data: { exists: false, checkedAt: new Date().toISOString() } };
    const po = await makePo('FAILED', 'PAID', 'NOT_FOUND', true);
    const first = await service.resubmit(user, po.id, { reason: 'r' } as never);
    const second = await service.resubmit(user, po.id, { reason: 'r' } as never);
    expect(second.id).toBe(first.id);
  });
  it('订单已取消 -> 阻止重推', async () => {
    const po = await makePo('FAILED', 'CANCELLED', 'NOT_FOUND', true);
    await expect(service.resubmit(user, po.id, { reason: 'r' } as never)).rejects.toBeInstanceOf(ConflictException);
  });
  it('非 NOT_FOUND/safe -> 阻止重推', async () => {
    const po = await makePo('FAILED', 'PAID', 'AMBIGUOUS', false);
    await expect(service.resubmit(user, po.id, { reason: 'r' } as never)).rejects.toBeInstanceOf(ConflictException);
  });
  it('复核后 AMBIGUOUS -> 阻止重推', async () => {
    existence = { status: 'supported', data: { exists: true, supplierOrderNumber: null, checkedAt: new Date().toISOString() } };
    const po = await makePo('FAILED', 'PAID', 'NOT_FOUND', true);
    await expect(service.resubmit(user, po.id, { reason: 'r' } as never)).rejects.toThrow('不明确');
    existence = { status: 'supported', data: { exists: false, checkedAt: new Date().toISOString() } };
  });
  it('锁被占用 -> 并发核实冲突', async () => {
    const po = await makePo('PENDING_ACCEPTANCE');
    const key = `purchase-verify:${createHash('sha256').update(po.id).digest('hex')}`;
    lockStore.set(key, '1');
    await expect(service.recheck(user, po.id)).rejects.toBeInstanceOf(ConflictException);
    lockStore.delete(key);
  });
});

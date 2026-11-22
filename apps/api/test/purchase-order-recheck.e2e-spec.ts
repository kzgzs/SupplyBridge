// SupplyBridge (c) 2026 www.djkz.top | 开发者: 微信 XTZDDJ / QQ 248197309 / admin@djkz.top
// REBUILT (Route B) — 依据 procurement/purchase-verification.service.ts recheck/persistRecheck（镜像原件）。原文件事故清零。
// 实库 + 桩连接器/redis 验证强制核实：一致/差异/不可读/查询失败保留旧结果/不支持/状态守卫。
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PrismaClient, Prisma } from '@prisma/client';
import { randomBytes, scryptSync } from 'node:crypto';
import { ConflictException } from '@nestjs/common';
import { PurchaseVerificationService } from '../src/procurement/purchase-verification.service';
import { FulfillmentStateService } from '../src/fulfillment/state-machine';
import { InventoryReservationService } from '../src/inventory/inventory-reservation.service';
import { InventoryAlertService } from '../src/inventory/inventory-alert.service';

const prisma = new PrismaClient();
const D = (v: string) => new Prisma.Decimal(v);
const suffix = `${Date.now()}-${randomBytes(2).toString('hex')}`;
const ids: Record<string, string> = {};
let remote: unknown = { status: 'supported', data: { supplierOrderNumber: 'SUP-1', status: 'RECEIVED' } };
let capsSupported = true;
const connector = { describeCapabilities: () => ({ getPurchaseOrderStatus: { status: capsSupported ? 'supported' : 'unsupported' }, purchaseOrderExists: { status: 'supported' } }), getPurchaseOrderStatus: async () => remote } as never;
const redis = { client: { set: async () => 'OK', del: async () => {} } } as never;
const alerts = new InventoryAlertService(prisma as never);
const service = new PurchaseVerificationService(prisma as never, connector, new FulfillmentStateService(), redis, new InventoryReservationService(), alerts);
let user: { sub: string; role: string; tenantId: string };
let supCounter = 0;

async function makePo(status: string) {
  const supplier = await prisma.supplier.create({ data: { tenantId: ids.tenantId, code: `sup-${suffix}-${supCounter++}`, name: '供应商' } });
  const order = await prisma.order.create({ data: { tenantId: ids.tenantId, storeId: ids.storeId, externalOrderId: `o-${suffix}-${supCounter}`, status: 'PAID' } });
  return prisma.purchaseOrder.create({ data: { tenantId: ids.tenantId, orderId: order.id, supplierId: supplier.id, status: status as never, totalCost: D('70'), frozenAt: new Date() } });
}

beforeAll(async () => {
  const tenant = await prisma.tenant.create({ data: { name: `Recheck-${suffix}`, status: 'ACTIVE' } });
  ids.tenantId = tenant.id;
  const store = await prisma.store.create({ data: { tenantId: tenant.id, platform: 'WOOCOMMERCE', externalId: `st-${suffix}`, name: '商城', webhookSecret: 's' } });
  ids.storeId = store.id;
  const salt = randomBytes(8).toString('hex');
  const u = await prisma.user.create({ data: { email: `rc-${suffix}@demo.test`, name: '管理员', status: 'ACTIVE', passwordHash: `scrypt$${salt}$${scryptSync('Pass123456', salt, 64).toString('hex')}` } });
  user = { sub: u.id, role: 'MERCHANT_ADMIN', tenantId: tenant.id };
  ids.userId = u.id;
});
afterAll(async () => {
  const t = ids.tenantId;
  await prisma.purchaseOrderVerification.deleteMany({ where: { tenantId: t } });
  await prisma.inventoryAlert.deleteMany({ where: { tenantId: t } });
  await prisma.auditLog.deleteMany({ where: { tenantId: t } });
  await prisma.purchaseOrder.deleteMany({ where: { tenantId: t } });
  await prisma.order.deleteMany({ where: { tenantId: t } });
  await prisma.supplier.deleteMany({ where: { tenantId: t } });
  await prisma.store.deleteMany({ where: { tenantId: t } });
  await prisma.tenant.deleteMany({ where: { id: t } });
  await prisma.user.deleteMany({ where: { id: ids.userId } });
  await prisma.$disconnect();
});

describe('采购单强制核实', () => {
  it('本地待接单 + 外部 RECEIVED -> MATCH', async () => {
    remote = { status: 'supported', data: { supplierOrderNumber: 'SUP-1', status: 'RECEIVED' } };
    const po = await makePo('PENDING_ACCEPTANCE');
    const res = await service.recheck(user, po.id);
    expect(res.result).toBe('MATCH');
    expect(res.requiresManual).toBe(false);
  });
  it('本地已接单 + 外部 SHIPPED -> MISMATCH 并告警', async () => {
    remote = { status: 'supported', data: { supplierOrderNumber: 'SUP-1', status: 'SHIPPED' } };
    const po = await makePo('ACCEPTED');
    const res = await service.recheck(user, po.id);
    expect(res.result).toBe('MISMATCH');
    expect(res.requiresManual).toBe(true);
    const alert = await prisma.inventoryAlert.findFirst({ where: { tenantId: ids.tenantId, targetId: po.id, type: 'purchase.recheck.mismatch' } });
    expect(alert).toBeTruthy();
  });
  it('外部单号缺失 -> UNREADABLE', async () => {
    remote = { status: 'supported', data: { status: 'RECEIVED' } };
    const po = await makePo('PENDING_ACCEPTANCE');
    const res = await service.recheck(user, po.id);
    expect(res.result).toBe('UNREADABLE');
  });
  it('未知外部状态 -> UNREADABLE', async () => {
    remote = { status: 'supported', data: { supplierOrderNumber: 'SUP-1', status: 'WEIRD' } };
    const po = await makePo('PENDING_ACCEPTANCE');
    const res = await service.recheck(user, po.id);
    expect(res.result).toBe('UNREADABLE');
  });
  it('查询失败 -> QUERY_FAILED 保留旧核实结果', async () => {
    remote = { status: 'failed', code: 'TIMEOUT', error: '超时', retryable: true };
    const po = await makePo('PENDING_ACCEPTANCE');
    await prisma.purchaseOrder.update({ where: { id: po.id }, data: { verificationResult: 'NOT_FOUND' } });
    const res = await service.recheck(user, po.id);
    expect(res.result).toBe('QUERY_FAILED');
    const refreshed = await prisma.purchaseOrder.findUnique({ where: { id: po.id } });
    expect(refreshed!.verificationResult).toBe('NOT_FOUND');
  });
  it('不支持的连接器能力 -> UNSUPPORTED', async () => {
    capsSupported = false;
    const po = await makePo('PENDING_ACCEPTANCE');
    const res = await service.recheck(user, po.id);
    expect(res.result).toBe('UNSUPPORTED');
    capsSupported = true;
  });
  it('已取消状态不允许强制核实', async () => {
    const po = await makePo('CANCELLED');
    await expect(service.recheck(user, po.id)).rejects.toBeInstanceOf(ConflictException);
  });
});

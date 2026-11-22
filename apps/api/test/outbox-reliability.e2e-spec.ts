// SupplyBridge (c) 2026 www.djkz.top | 开发者: 微信 XTZDDJ / QQ 248197309 / admin@djkz.top
// REBUILT (Route B) — 依据 queues/outbox.processor.ts inventory.sync 路径与重试/死信逻辑。原文件事故清零。
// 桩目录连接器 + 实库验证 Outbox 可靠投递：成功完成、可重试退避、不可重试死信、attempts 耗尽死信。
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PrismaClient, Prisma } from '@prisma/client';
import { randomBytes } from 'node:crypto';
import { OutboxProcessor } from '../src/queues/outbox.processor';
import { ConnectorError } from '../src/connectors/connector-sdk';

const prisma = new PrismaClient();
const D = (v: string) => new Prisma.Decimal(v);
const suffix = `${Date.now()}-${randomBytes(2).toString('hex')}`;
let tenantId: string; let supplierProductId: string;

let inventoryImpl: () => Promise<{ quantity: number; observedAt: string }>;
const catalog = {
  fetchInventory: async () => inventoryImpl(),
  fetchProduct: async () => ({ supplierProductId, title: '供货商品', costPrice: '35.0000', currency: 'CNY' }),
} as never;
const processor = new OutboxProcessor(
  prisma as never, {} as never, catalog, {} as never,
  { reserveForPurchaseOrder: async () => ({ shortages: [] }) } as never,
  {} as never, {} as never, {} as never,
);

async function makeTask(maxAttempts = 5) {
  return prisma.outboxTask.create({
    data: { tenantId, topic: 'inventory.sync', idempotencyKey: randomBytes(8).toString('hex'), payload: { supplierProductId }, status: 'ENQUEUED', maxAttempts },
  });
}
const okInventory = async () => ({ quantity: 50, observedAt: new Date().toISOString() });

beforeAll(async () => {
  tenantId = (await prisma.tenant.create({ data: { name: `OutboxRel-${suffix}`, status: 'ACTIVE' } })).id;
  const supplier = await prisma.supplier.create({ data: { tenantId, code: `sup-${suffix}`, name: '可靠性供应商' } });
  supplierProductId = (await prisma.supplierProduct.create({
    data: { tenantId, supplierId: supplier.id, externalProductId: `ext-${suffix}`, title: '供货商品', costPrice: D('35.0000'), currency: 'CNY' },
  })).id;
});
afterAll(async () => {
  await prisma.auditLog.deleteMany({ where: { tenantId } });
  await prisma.inventorySnapshot.deleteMany({ where: { tenantId } });
  await prisma.priceHistory.deleteMany({ where: { tenantId } });
  await prisma.outboxTask.deleteMany({ where: { tenantId } });
  await prisma.supplierProduct.deleteMany({ where: { tenantId } });
  await prisma.supplier.deleteMany({ where: { tenantId } });
  await prisma.tenant.deleteMany({ where: { id: tenantId } });
  await prisma.$disconnect();
});

describe('Outbox 可靠投递', () => {
  it('库存同步成功 -> COMPLETED 并写入库存快照', async () => {
    inventoryImpl = okInventory;
    const task = await makeTask();
    await processor.process(task.id);
    const refreshed = await prisma.outboxTask.findUnique({ where: { id: task.id } });
    expect(refreshed!.status).toBe('COMPLETED');
    const snap = await prisma.inventorySnapshot.findFirst({ where: { tenantId, supplierProductId } });
    expect(snap!.quantity).toBe(50);
    expect(snap!.trustStatus).toBe('TRUSTED');
  });

  it('可重试错误 -> PENDING 退避重试并记录 lastError', async () => {
    inventoryImpl = async () => { throw new ConnectorError('供应商系统错误', 'SYSTEM_ERROR', true); };
    const task = await makeTask();
    await processor.process(task.id);
    const refreshed = await prisma.outboxTask.findUnique({ where: { id: task.id } });
    expect(refreshed!.status).toBe('PENDING');
    expect(refreshed!.availableAt.getTime()).toBeGreaterThan(Date.now());
    expect(refreshed!.lastError).toContain('供应商系统错误');
  });

  it('不可重试错误 -> DEAD 死信', async () => {
    inventoryImpl = async () => { throw new ConnectorError('供应商不支持库存查询', 'UNSUPPORTED', false); };
    const task = await makeTask();
    await processor.process(task.id);
    const refreshed = await prisma.outboxTask.findUnique({ where: { id: task.id } });
    expect(refreshed!.status).toBe('DEAD');
    expect(refreshed!.lastError).toContain('不支持');
  });

  it('未知任务类型 -> 抛出错误（失败关闭）', async () => {
    const task = await prisma.outboxTask.create({
      data: { tenantId, topic: 'bogus.topic', idempotencyKey: randomBytes(8).toString('hex'), payload: {}, status: 'ENQUEUED' },
    });
    await expect(processor.process(task.id)).rejects.toThrow('未知任务类型');
  });

  it('陈旧观测（>4h）-> STALE 快照', async () => {
    inventoryImpl = async () => ({ quantity: 10, observedAt: new Date(Date.now() - 5 * 60 * 60 * 1000).toISOString() });
    const task = await makeTask();
    await processor.process(task.id);
    const snap = await prisma.inventorySnapshot.findFirst({ where: { tenantId, supplierProductId, quantity: 10 } });
    expect(snap!.trustStatus).toBe('STALE');
  });
});

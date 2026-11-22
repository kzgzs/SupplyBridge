// SupplyBridge (c) 2026 www.djkz.top | 开发者: 微信 XTZDDJ / QQ 248197309 / admin@djkz.top
// REBUILT (Route B) — 依据 inventory/inventory-maintenance.scheduler.ts + procurement/purchase-verification.scheduler.ts（镜像原件，第51阶段）。原文件事故清零。
// 桩服务验证调度器 runOnce 重入守卫、错误吞没、onModuleInit 环境开关、onModuleDestroy 清理。
import { afterEach, describe, expect, it, vi } from 'vitest';
import { InventoryMaintenanceScheduler } from '../src/inventory/inventory-maintenance.scheduler';
import { PurchaseVerificationScheduler } from '../src/procurement/purchase-verification.scheduler';

function makeInvScheduler(overrides: { scanExpirations?: () => Promise<void>; reconcile?: () => Promise<void>; scanAll?: () => Promise<void> } = {}) {
  const calls: string[] = [];
  const maintenance = { scanExpirations: overrides.scanExpirations ?? (async () => { calls.push('expirations'); }), reconcile: overrides.reconcile ?? (async () => { calls.push('reconcile'); }) };
  const shipmentEvidence = { scanAll: overrides.scanAll ?? (async () => { calls.push('evidence'); }) };
  const scheduler = new InventoryMaintenanceScheduler(maintenance as never, shipmentEvidence as never);
  return { scheduler, calls };
}

afterEach(() => { delete process.env.INVENTORY_MAINTENANCE_ENABLED; delete process.env.PURCHASE_RECONCILIATION_ENABLED; vi.restoreAllMocks(); });

describe('库存维护调度器', () => {
  it('runOnce 依次执行过期扫描/对账/物流证据', async () => {
    const { scheduler, calls } = makeInvScheduler();
    await scheduler.runOnce();
    expect(calls).toEqual(['expirations', 'reconcile', 'evidence']);
  });
  it('重入守卫：运行中第二次调用直接返回', async () => {
    let release!: () => void;
    const gate = new Promise<void>((r) => { release = r; });
    const { scheduler, calls } = makeInvScheduler({ scanExpirations: async () => { await gate; calls.push('expirations'); } });
    const p1 = scheduler.runOnce();
    await scheduler.runOnce();
    expect(calls).toEqual([]);
    release();
    await p1;
    expect(calls).toEqual(['expirations', 'reconcile', 'evidence']);
  });
  it('底层抛错被吞没且复位运行标志', async () => {
    let first = true;
    const { scheduler, calls } = makeInvScheduler({ scanExpirations: async () => { if (first) { first = false; throw new Error('boom'); } calls.push('expirations'); } });
    await expect(scheduler.runOnce()).resolves.toBeUndefined();
    await scheduler.runOnce();
    expect(calls).toContain('reconcile');
  });
  it('环境开关 false 不启动定时器', () => {
    process.env.INVENTORY_MAINTENANCE_ENABLED = 'false';
    const { scheduler } = makeInvScheduler();
    scheduler.onModuleInit();
    expect((scheduler as unknown as { timer?: unknown }).timer).toBeUndefined();
  });
  it('默认启动定时器并在销毁时清理', () => {
    const { scheduler } = makeInvScheduler();
    scheduler.onModuleInit();
    expect((scheduler as unknown as { timer?: unknown }).timer).toBeDefined();
    scheduler.onModuleDestroy();
  });
});

describe('采购核验调度器', () => {
  it('runOnce 执行未确认扫描', async () => {
    const calls: string[] = [];
    const scheduler = new PurchaseVerificationScheduler({ scanUnconfirmed: async () => { calls.push('scan'); } } as never);
    await scheduler.runOnce();
    expect(calls).toEqual(['scan']);
  });
  it('错误吞没', async () => {
    const scheduler = new PurchaseVerificationScheduler({ scanUnconfirmed: async () => { throw new Error('x'); } } as never);
    await expect(scheduler.runOnce()).resolves.toBeUndefined();
  });
  it('环境开关 false 不启动', () => {
    process.env.PURCHASE_RECONCILIATION_ENABLED = 'false';
    const scheduler = new PurchaseVerificationScheduler({ scanUnconfirmed: async () => {} } as never);
    scheduler.onModuleInit();
    expect((scheduler as unknown as { timer?: unknown }).timer).toBeUndefined();
  });
});

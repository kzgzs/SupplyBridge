// SupplyBridge (c) 2026 www.djkz.top | 开发者: 微信 XTZDDJ / QQ 248197309 / admin@djkz.top
// REBUILT (Route B) — 依据 inventory/inventory-issue.service.ts（镜像原件，第6阶段）。原文件事故清零。
// 实库验证库存异常处理状态机（确认/解决/忽略/重开）、管理员权限、忽略必填原因与审计流水。
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PrismaClient, InventoryIssueActionType } from '@prisma/client';
import { ForbiddenException, NotFoundException } from '@nestjs/common';
import { randomBytes, randomUUID, scryptSync } from 'node:crypto';
import { InventoryIssueService } from '../src/inventory/inventory-issue.service';

const prisma = new PrismaClient();
const suffix = `${Date.now()}-${randomBytes(2).toString('hex')}`;
const alerts = { raise: async () => {}, resolve: async () => {} } as never;
const evidence = { describeForPurchaseOrder: async () => null } as never;
const svc = new InventoryIssueService(prisma as never, alerts, evidence);
const ids: Record<string, string> = {};
const admin = () => ({ sub: ids.userId, role: 'MERCHANT_ADMIN', tenantId: ids.tenantId });

async function makeIssue(status = 'OPEN') {
  return prisma.inventoryReconciliationIssue.create({
    data: { tenantId: ids.tenantId, type: 'SNAPSHOT_MISSING', severity: 'WARNING', fingerprint: randomBytes(10).toString('hex'), summary: '缺少库存快照', status: status as never, detectedAt: new Date(), lastSeenAt: new Date() },
  });
}

beforeAll(async () => {
  const tenant = await prisma.tenant.create({ data: { name: `InvIssue-${suffix}`, status: 'ACTIVE' } });
  ids.tenantId = tenant.id;
  const salt = randomBytes(8).toString('hex');
  const user = await prisma.user.create({ data: { email: `issue-${suffix}@demo.test`, name: '管理员', status: 'ACTIVE', passwordHash: `scrypt$${salt}$${scryptSync('Pass123456', salt, 64).toString('hex')}` } });
  ids.userId = user.id;
});
afterAll(async () => {
  const t = ids.tenantId;
  await prisma.inventoryIssueAction.deleteMany({ where: { tenantId: t } });
  await prisma.inventoryReconciliationIssue.deleteMany({ where: { tenantId: t } });
  await prisma.auditLog.deleteMany({ where: { tenantId: t } });
  await prisma.tenant.deleteMany({ where: { id: t } });
  await prisma.user.deleteMany({ where: { id: ids.userId } });
  await prisma.$disconnect();
});

describe('第6阶段 库存异常处理', () => {
  it('非管理员禁止处理', async () => {
    const issue = await makeIssue();
    await expect(svc.act({ sub: ids.userId, role: 'MERCHANT_STAFF', tenantId: ids.tenantId }, issue.id, InventoryIssueActionType.ACKNOWLEDGE, {})).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('忽略异常必须填写原因', async () => {
    const issue = await makeIssue();
    await expect(svc.act(admin(), issue.id, InventoryIssueActionType.IGNORE, {})).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('OPEN -> ACKNOWLEDGE -> RESOLVE 状态机与审计', async () => {
    const issue = await makeIssue();
    const acked = await svc.act(admin(), issue.id, InventoryIssueActionType.ACKNOWLEDGE, {});
    expect(acked.status).toBe('ACKNOWLEDGED');
    const resolved = await svc.act(admin(), issue.id, InventoryIssueActionType.RESOLVE, { note: '已补快照' });
    expect(resolved.status).toBe('RESOLVED');
    const actions = await prisma.inventoryIssueAction.findMany({ where: { issueId: issue.id } });
    expect(actions.length).toBe(2);
    const audit = await prisma.auditLog.findFirst({ where: { tenantId: ids.tenantId, targetId: issue.id, action: 'inventory_issue.resolve' } });
    expect(audit).toBeTruthy();
  });

  it('已解决异常不能忽略', async () => {
    const issue = await makeIssue('RESOLVED');
    await expect(svc.act(admin(), issue.id, InventoryIssueActionType.IGNORE, { note: 'x' })).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('已忽略异常需先重开才能解决', async () => {
    const issue = await makeIssue('IGNORED');
    await expect(svc.act(admin(), issue.id, InventoryIssueActionType.RESOLVE, {})).rejects.toBeInstanceOf(ForbiddenException);
    const reopened = await svc.act(admin(), issue.id, InventoryIssueActionType.REOPEN, {});
    expect(reopened.status).toBe('OPEN');
  });

  it('OPEN -> IGNORE（带原因）-> IGNORED', async () => {
    const issue = await makeIssue();
    const ignored = await svc.act(admin(), issue.id, InventoryIssueActionType.IGNORE, { note: '已知误报' });
    expect(ignored.status).toBe('IGNORED');
    expect(ignored.lastNote).toBe('已知误报');
  });

  it('仅 OPEN 可确认，非 OPEN 确认被拒', async () => {
    const issue = await makeIssue('ACKNOWLEDGED');
    await expect(svc.act(admin(), issue.id, InventoryIssueActionType.ACKNOWLEDGE, {})).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('get 跨租户/不存在抛 NotFound', async () => {
    await expect(svc.get(admin(), randomUUID())).rejects.toBeInstanceOf(NotFoundException);
    const issue = await makeIssue();
    await expect(svc.get({ sub: ids.userId, role: 'MERCHANT_ADMIN', tenantId: randomUUID() }, issue.id)).rejects.toBeInstanceOf(NotFoundException);
  });

  it('list 按状态过滤', async () => {
    await makeIssue('OPEN');
    const open = await svc.list(admin(), { status: 'OPEN' });
    expect(open.every((i) => i.status === 'OPEN')).toBe(true);
    expect(open.length).toBeGreaterThanOrEqual(1);
  });
});

// SupplyBridge (c) 2026 www.djkz.top | 开发者: 微信 XTZDDJ / QQ 248197309 / admin@djkz.top
// REBUILT (Route B) — 依据 integrations/integrations.service.ts OAuth 流程 + credential-crypto.service.ts + alibaba-oauth.types.ts（镜像原件，第42阶段）。原文件事故清零。
// 实库+真实 Redis/Crypto+桩 OAuth 客户端验证：state 一次性/回调建号加密/列表脱敏/本地检查/解除/刷新幂等/invalidGrant 解除/歧义保留/共享开关/租户隔离。
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PrismaClient } from '@prisma/client';
import { randomBytes, scryptSync } from 'node:crypto';
import { IntegrationsService } from '../src/integrations/integrations.service';
import { CredentialCryptoService } from '../src/integrations/credential-crypto.service';
import { RedisService } from '../src/redis/redis.service';
import type { AlibabaOAuthClient, AlibabaTokenSet } from '../src/integrations/alibaba-oauth.types';

process.env.OAUTH_CREDENTIALS_KEY ||= randomBytes(32).toString('hex');
const prisma = new PrismaClient();
const redis = new RedisService();
const crypto = new CredentialCryptoService();
const suffix = `${Date.now()}-${randomBytes(2).toString('hex')}`;
const ids: Record<string, string> = {};

let refreshBehavior: 'ok' | 'invalidGrant' | 'ambiguous' = 'ok';
const tokenSet = (over: Partial<AlibabaTokenSet> = {}): AlibabaTokenSet => ({ accessToken: `at-${randomBytes(4).toString('hex')}`, refreshToken: `rt-${randomBytes(4).toString('hex')}`, expiresInSeconds: 3600, memberId: 'm-1', ...over });
const stubClient: AlibabaOAuthClient = {
  buildAuthorizeUrl: ({ state }) => `https://mock.1688/auth?state=${state}`,
  exchangeCode: async () => tokenSet(),
  refresh: async () => {
    if (refreshBehavior === 'invalidGrant') throw Object.assign(new Error('invalid_grant'), { invalidGrant: true });
    if (refreshBehavior === 'ambiguous') throw new Error('network timeout');
    return tokenSet();
  },
};
const svc = new IntegrationsService(prisma as never, redis as never, crypto, stubClient);
let user: { tenantId: string; sub: string; role: string };

async function authorize() {
  const start = await svc.startAuthorization(user as never, '测试授权');
  return svc.handleCallback('code-1', start.state);
}

beforeAll(async () => {
  const tenant = await prisma.tenant.create({ data: { name: `OAuth-${suffix}`, status: 'ACTIVE' } });
  ids.tenantId = tenant.id;
  const salt = randomBytes(16).toString('hex');
  const u = await prisma.user.create({ data: { email: `oauth-${suffix}@t.com`, name: '管理员', status: 'ACTIVE', passwordHash: `scrypt$${salt}$${scryptSync('pw', salt, 64).toString('hex')}` } });
  ids.userId = u.id;
  user = { tenantId: tenant.id, sub: u.id, role: 'TENANT_ADMIN' };
});
afterAll(async () => {
  const t = ids.tenantId;
  await prisma.auditLog.deleteMany({ where: { tenantId: t } });
  await prisma.integrationAccount.deleteMany({ where: { tenantId: t } });
  await prisma.user.deleteMany({ where: { id: ids.userId } });
  await prisma.tenant.deleteMany({ where: { id: t } });
  await prisma.$disconnect();
  await redis.onModuleDestroy();
});

describe('1688 OAuth 授权生命周期', () => {
  it('发起授权写入 state 并返回 MOCK 授权链接', async () => {
    const start = await svc.startAuthorization(user as never, '标签');
    expect(start.mode).toBe('MOCK');
    expect(start.expiresInSeconds).toBe(600);
    expect(start.authorizationUrl).toContain(start.state);
    const raw = await redis.client.get(`oauth:1688:state:${start.state}`);
    expect(raw).toBeTruthy();
    expect(JSON.parse(raw!).tenantId).toBe(ids.tenantId);
  });
  it('回调消费 state 建立加密账号', async () => {
    const result = await authorize();
    ids.accountId = result.accountId;
    expect(result.status).toBe('ACTIVE');
    const account = await prisma.integrationAccount.findUniqueOrThrow({ where: { id: result.accountId } });
    const stored = JSON.parse(crypto.decrypt(account.encryptedCredentials));
    expect(stored.accessToken).toBeTruthy();
    expect(stored.appKey).toBe('MOCK_APP');
    const audit = await prisma.auditLog.findFirst({ where: { tenantId: ids.tenantId, action: 'integration.1688.authorized', targetId: result.accountId } });
    expect(audit).not.toBeNull();
  });
  it('state 一次性消费防重放', async () => {
    const start = await svc.startAuthorization(user as never);
    await svc.handleCallback('code', start.state);
    await expect(svc.handleCallback('code', start.state)).rejects.toThrow();
  });
  it('无效 state 拒绝', async () => {
    await expect(svc.handleCallback('code', 'nonexistent-state')).rejects.toThrow();
  });
  it('列表脱敏不含凭据并标记过期', async () => {
    const list = await svc.listAccounts(user as never);
    expect(list.length).toBeGreaterThan(0);
    for (const a of list) expect((a as Record<string, unknown>).encryptedCredentials).toBeUndefined();
    const found = list.find((a) => a.id === ids.accountId);
    expect(found!.isExpired).toBe(false);
  });
  it('本地检查只证明保存状态', async () => {
    const check = await svc.testAuthorization(user as never, ids.accountId);
    expect(check.localCheck).toBe('VALID');
  });
  it('刷新成功更新令牌与有效期', async () => {
    refreshBehavior = 'ok';
    const result = await svc.refresh(user as never, ids.accountId);
    expect(result.idempotent).toBe(false);
    expect(result.status).toBe('ACTIVE');
  });
  it('30 秒内重复刷新幂等', async () => {
    const result = await svc.refresh(user as never, ids.accountId);
    expect(result.idempotent).toBe(true);
  });
  it('invalidGrant 刷新解除授权', async () => {
    const acct = await authorize();
    refreshBehavior = 'invalidGrant';
    const result = await svc.refresh(user as never, acct.accountId);
    expect(result.status).toBe('REVOKED');
    refreshBehavior = 'ok';
  });
  it('歧义错误保留原状态', async () => {
    const acct = await authorize();
    refreshBehavior = 'ambiguous';
    const result = await svc.refresh(user as never, acct.accountId);
    expect(result.ambiguous).toBe(true);
    expect(result.status).toBe('ACTIVE');
    refreshBehavior = 'ok';
  });
  it('已解除账号不能刷新', async () => {
    const acct = await authorize();
    await svc.revoke(user as never, acct.accountId);
    await expect(svc.refresh(user as never, acct.accountId)).rejects.toThrow();
  });
  it('解除授权写审计', async () => {
    const acct = await authorize();
    const result = await svc.revoke(user as never, acct.accountId);
    expect(result.status).toBe('REVOKED');
    const audit = await prisma.auditLog.findFirst({ where: { tenantId: ids.tenantId, action: 'integration.1688.revoked', targetId: acct.accountId } });
    expect(audit).not.toBeNull();
  });
  it('租户级账号共享开关与幂等', async () => {
    const acct = await authorize();
    const on = await svc.setSharedAcrossStores(user as never, acct.accountId, true);
    expect(on.sharedAcrossStores).toBe(true);
    expect(on.idempotent).toBe(false);
    const again = await svc.setSharedAcrossStores(user as never, acct.accountId, true);
    expect(again.idempotent).toBe(true);
  });
  it('商店级账号拒绝共享开关', async () => {
    const store = await prisma.store.create({ data: { tenantId: ids.tenantId, platform: 'WOOCOMMERCE', externalId: `oauth-${suffix}`, name: '店', webhookSecret: 's' } });
    const acct = await prisma.integrationAccount.create({ data: { tenantId: ids.tenantId, storeId: store.id, provider: 'ALIBABA_1688', encryptedCredentials: 'enc', status: 'ACTIVE', expiresAt: new Date(Date.now() + 86400000) } });
    await expect(svc.setSharedAcrossStores(user as never, acct.id, true)).rejects.toThrow();
    await prisma.integrationAccount.deleteMany({ where: { id: acct.id } });
    await prisma.store.deleteMany({ where: { id: store.id } });
  });
  it('跨租户账号不可访问', async () => {
    const other = { tenantId: 'other-tenant', sub: ids.userId, role: 'TENANT_ADMIN' };
    await expect(svc.testAuthorization(other as never, ids.accountId)).rejects.toThrow();
  });
});

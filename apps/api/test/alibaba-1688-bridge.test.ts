// SupplyBridge (c) 2026 www.djkz.top | 开发者: 微信 XTZDDJ / QQ 248197309 / admin@djkz.top
// REBUILT (Route B) — 依据 integrations/connectors/alibaba-1688/alibaba-1688-bridge.connector.ts（镜像原件，第44/45阶段）。
// 原文件事故清零。mock Prisma/BridgeClient 验证商店上下文失败关闭、模式白名单、代销资格三态、门禁聚合。
import { describe, expect, it, vi } from 'vitest';
import { Alibaba1688BridgeConnector } from '../src/integrations/connectors/alibaba-1688/alibaba-1688-bridge.connector';

function makeConnector(prismaOver: any = {}, bridgeOver: any = {}) {
  const prisma = {
    store: { findUnique: vi.fn(), findMany: vi.fn(async () => []) },
    supplierProduct: { findFirst: vi.fn(async () => null) },
    purchaseOrder: { findFirst: vi.fn(async () => null) },
    productMapping: { findFirst: vi.fn(async () => null) },
    ...prismaOver,
  };
  const bridge = { execute: vi.fn(async () => ({ ok: true, source: 'MOCK_1688_LOCAL', result: {}, checkedAt: 'x' })), ...bridgeOver };
  return { connector: new Alibaba1688BridgeConnector(prisma as any, bridge as any), prisma, bridge };
}
const baseInput = { idempotencyKey: 'po-1', tenantId: 't1', purchaseOrderId: 'po-1', supplierId: 's1', currency: 'CNY', items: [] as any[] };

describe('1688 Bridge 连接器安全契约', () => {
  it('能力默认 unverified（等待站长配置）', () => {
    const { connector } = makeConnector();
    expect(connector.describeCapabilities().createPurchaseOrder.status).toBe('unverified');
  });

  it('只读调用缺少权威商店上下文失败关闭 STORE_CONTEXT_REQUIRED', async () => {
    const { connector } = makeConnector();
    const r = await connector.testConnection({ tenantId: 't1', supplierId: 's1' });
    expect(r.status).toBe('failed');
    if (r.status === 'failed') expect(r.error).toContain('STORE_CONTEXT_REQUIRED');
  });

  it('缺少租户上下文失败关闭', async () => {
    const { connector } = makeConnector();
    const r = await connector.getOfferDetail('offer-1', { storeId: 'store-1' });
    expect(r.status).toBe('failed');
  });

  it('采购模式缺失/非法失败关闭，不降级 GENERAL', async () => {
    const { connector } = makeConnector();
    const r = await connector.createPurchaseOrder({ ...baseInput, mode: undefined as any });
    expect(r.status).toBe('failed');
    if (r.status === 'failed') expect(r.code).toBe('INVALID_REQUEST');
    const r2 = await connector.createPurchaseOrder({ ...baseInput, mode: 'HACKED' as any });
    expect(r2.status).toBe('failed');
  });

  it('FENXIAO 缺少代销凭证 FENXIAO_RELATIONSHIP_MISSING', async () => {
    const { connector } = makeConnector();
    const r = await connector.createPurchaseOrder({ ...baseInput, mode: 'FENXIAO' });
    expect(r.status).toBe('failed');
    if (r.status === 'failed') expect(r.code).toBe('FENXIAO_RELATIONSHIP_MISSING');
  });

  it('FENXIAO active=false 视为缺失', async () => {
    const { connector } = makeConnector();
    const r = await connector.createPurchaseOrder({ ...baseInput, mode: 'FENXIAO', fenxiaoRelationship: { active: false, qualification: 'MOCK_TEST' } });
    expect(r.status).toBe('failed');
    if (r.status === 'failed') expect(r.code).toBe('FENXIAO_RELATIONSHIP_MISSING');
  });

  it('FENXIAO UNVERIFIED 失败关闭 FENXIAO_RELATIONSHIP_UNVERIFIED', async () => {
    const { connector } = makeConnector();
    const r = await connector.createPurchaseOrder({ ...baseInput, mode: 'FENXIAO', fenxiaoRelationship: { active: true, qualification: 'UNVERIFIED' } });
    expect(r.status).toBe('failed');
    if (r.status === 'failed') expect(r.code).toBe('FENXIAO_RELATIONSHIP_UNVERIFIED');
  });

  it('FENXIAO 非法资格态按未验证失败关闭', async () => {
    const { connector } = makeConnector();
    const r = await connector.createPurchaseOrder({ ...baseInput, mode: 'FENXIAO', fenxiaoRelationship: { active: true, qualification: 'BOGUS' as any } });
    expect(r.status).toBe('failed');
    if (r.status === 'failed') expect(r.code).toBe('FENXIAO_RELATIONSHIP_UNVERIFIED');
  });

  it('门禁聚合取最保守状态，liveProcurementEnabled 恒 false', async () => {
    const stores = [
      { id: 'st1', tenantId: 't1', name: 'A', platform: 'WOOCOMMERCE', settings: { baseUrl: 'https://a.com' }, webhookSecret: 'k', createdAt: new Date() },
      { id: 'st2', tenantId: 't1', name: 'B', platform: 'WOOCOMMERCE', settings: { baseUrl: 'https://b.com' }, webhookSecret: 'k', createdAt: new Date() },
    ];
    const { connector } = makeConnector(
      { store: { findUnique: vi.fn(async ({ where }: any) => stores.find((s) => s.id === where.id)), findMany: vi.fn(async () => stores) } },
      { execute: vi.fn(async ({ request }: any) => ({ ok: true, source: 'MOCK_1688_LOCAL', result: { state: request.storeId === 'st1' ? 'MOCK' : 'CREDENTIAL_INVALID', liveProcurementEnabled: false, bridgeConfigured: true, reasons: [], checkedAt: 'x' }, checkedAt: 'x' })) },
    );
    const gate = await connector.describeGateStatus('t1');
    expect(gate.scope).toBe('TENANT_AGGREGATE');
    expect(gate.liveProcurementEnabled).toBe(false);
    expect(gate.state).toBe('CREDENTIAL_INVALID');
    if (gate.scope === 'TENANT_AGGREGATE') expect(gate.stores).toHaveLength(2);
  });

  it('无商店时门禁聚合 NOT_CONFIGURED 失败关闭', async () => {
    const { connector } = makeConnector();
    const gate = await connector.describeGateStatus('t1');
    expect(gate.state).toBe('NOT_CONFIGURED');
  });

  it('单商店未配置 baseUrl 返回 NOT_CONFIGURED', async () => {
    const { connector } = makeConnector({ store: { findUnique: vi.fn(async () => ({ id: 'st1', tenantId: 't1', name: 'A', settings: {}, webhookSecret: '' })), findMany: vi.fn(async () => []) } });
    const gate = await connector.describeGateStatus('t1', 'st1');
    expect(gate.state).toBe('NOT_CONFIGURED');
    expect(gate.liveProcurementEnabled).toBe(false);
  });
});

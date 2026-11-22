// SupplyBridge (c) 2026 www.djkz.top | 开发者: 微信 XTZDDJ / QQ 248197309 / admin@djkz.top
// REBUILT (Route B) — 依据 integrations/alibaba-catalog.service.ts（镜像原件）。原文件事故清零。
// 实库 + 桩目录客户端验证：查询装饰/新鲜度/导入供货商品与快照/价格历史/规格映射与冲突/映射核实状态。
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PrismaClient, Prisma } from '@prisma/client';
import { randomBytes } from 'node:crypto';
import { BadRequestException, ConflictException } from '@nestjs/common';
import { AlibabaCatalogService } from '../src/integrations/alibaba-catalog.service';
import { known, notProvided, unknownField, type AlibabaOfferDetail } from '../src/integrations/alibaba-catalog.types';

const prisma = new PrismaClient();
const D = (v: string) => new Prisma.Decimal(v);
const suffix = `${Date.now()}-${randomBytes(2).toString('hex')}`;
const ids: Record<string, string> = {};
function baseOffer(): AlibabaOfferDetail {
  return { offerId: `offer-${suffix}`, openOfferId: null, title: '1688商品', imageUrl: null, status: 'published', attributes: {}, minOrderQuantity: known(2), currency: 'CNY', wholesalePrice: known('35'), consignPrice: known('30'), quantityAvailable: known(100), skus: [{ specId: 'spec-1', skuId: 'sku-1', attributes: { color: 'red' }, imageUrl: null, wholesalePrice: known('35'), consignPrice: known('30'), quantityAvailable: known(50) }], observedAt: new Date().toISOString(), source: 'MOCK_1688' };
}
let offer = baseOffer();
const client = { source: 'MOCK_1688', getOffer: async () => offer, getOfferSkus: async () => offer.skus } as never;
const service = new AlibabaCatalogService(prisma as never, {} as never, client);
const user = () => ({ sub: ids.userId, role: 'MERCHANT_ADMIN', tenantId: ids.tenantId }) as never;

beforeAll(async () => {
  const tenant = await prisma.tenant.create({ data: { name: `Cat-${suffix}`, status: 'ACTIVE' } });
  ids.tenantId = tenant.id;
  const store = await prisma.store.create({ data: { tenantId: tenant.id, platform: 'WOOCOMMERCE', externalId: `st-${suffix}`, name: '商城', webhookSecret: 's' } });
  const supplier = await prisma.supplier.create({ data: { tenantId: tenant.id, code: `sup-${suffix}`, name: '供应商' } });
  ids.supplierId = supplier.id;
  const product = await prisma.product.create({ data: { tenantId: tenant.id, storeId: store.id, externalId: `p-${suffix}`, title: '商品', skus: { create: { tenantId: tenant.id, externalSku: `sku-${suffix}` } } }, include: { skus: true } });
  ids.skuId = product.skus[0].id;
  ids.userId = randomBytes(16).toString('hex');
});
afterAll(async () => {
  const t = ids.tenantId;
  await prisma.priceHistory.deleteMany({ where: { tenantId: t } });
  await prisma.inventorySnapshot.deleteMany({ where: { tenantId: t } });
  await prisma.productMapping.deleteMany({ where: { tenantId: t } });
  await prisma.supplierProduct.deleteMany({ where: { tenantId: t } });
  await prisma.productSku.deleteMany({ where: { tenantId: t } });
  await prisma.product.deleteMany({ where: { tenantId: t } });
  await prisma.supplier.deleteMany({ where: { tenantId: t } });
  await prisma.store.deleteMany({ where: { tenantId: t } });
  await prisma.tenant.deleteMany({ where: { id: t } });
  await prisma.$disconnect();
});

describe('1688 目录服务', () => {
  it('查询装饰 FRESH/TRUSTED 且不可自动采购', async () => {
    offer = baseOffer();
    const res = await service.getOffer(user(), offer.offerId);
    expect(res.freshness).toBe('FRESH');
    expect(res.inventory.trustStatus).toBe('TRUSTED');
    expect(res.autoPurchaseEligible).toBe(false);
  });
  it('过期快照标记 STALE', async () => {
    offer = { ...baseOffer(), observedAt: new Date(Date.now() - 10 * 60 * 1000).toISOString() };
    const res = await service.getOffer(user(), offer.offerId);
    expect(res.freshness).toBe('STALE');
    expect(res.inventory.trustStatus).toBe('STALE');
    offer = baseOffer();
  });
  it('导入创建供货商品与库存快照（优先分销价）', async () => {
    offer = baseOffer();
    const res = await service.importOffer(user(), { supplierId: ids.supplierId, offerId: offer.offerId } as never);
    expect(res.created).toBe(true);
    expect(res.importedPriceType).toBe('CONSIGN');
    const sp = await prisma.supplierProduct.findUnique({ where: { id: res.supplierProductId } });
    expect(sp!.costPrice.equals(D('30'))).toBe(true);
    const snap = await prisma.inventorySnapshot.findFirst({ where: { supplierProductId: res.supplierProductId } });
    expect(snap!.quantity).toBe(100);
    ids.supplierProductId = res.supplierProductId;
  });
  it('再次导入价格变化记录价格历史', async () => {
    offer = { ...baseOffer(), consignPrice: known('28') };
    const res = await service.importOffer(user(), { supplierId: ids.supplierId, offerId: offer.offerId } as never);
    expect(res.created).toBe(false);
    const hist = await prisma.priceHistory.findFirst({ where: { supplierProductId: ids.supplierProductId } });
    expect(hist).toBeTruthy();
    expect(hist!.newPrice.equals(D('28'))).toBe(true);
    offer = baseOffer();
  });
  it('缺少明确价格不能导入', async () => {
    offer = { ...baseOffer(), consignPrice: notProvided(), wholesalePrice: unknownField() };
    await expect(service.importOffer(user(), { supplierId: ids.supplierId, offerId: offer.offerId } as never)).rejects.toBeInstanceOf(BadRequestException);
    offer = baseOffer();
  });
  it('供应商不属于租户拒绝', async () => {
    await expect(service.importOffer(user(), { supplierId: randomBytes(16).toString('hex'), offerId: offer.offerId } as never)).rejects.toBeInstanceOf(BadRequestException);
  });
  it('创建规格映射并冲突保护', async () => {
    offer = baseOffer();
    const mapping = await service.createSpecMapping(user(), { skuId: ids.skuId, supplierProductId: ids.supplierProductId, externalSpecId: 'spec-1' } as never);
    expect(mapping.externalSpecId).toBe('spec-1');
    ids.mappingId = mapping.id;
    await expect(service.createSpecMapping(user(), { skuId: ids.skuId, supplierProductId: ids.supplierProductId, externalSpecId: 'spec-1' } as never)).rejects.toBeInstanceOf(ConflictException);
  });
  it('核实映射 VALID', async () => {
    offer = baseOffer();
    const res = await service.checkMapping(user(), ids.mappingId);
    expect(res.status).toBe('VALID');
  });
  it('核实规格失效 SPEC_NOT_FOUND', async () => {
    offer = { ...baseOffer(), skus: [] };
    const res = await service.checkMapping(user(), ids.mappingId);
    expect(res.status).toBe('SPEC_NOT_FOUND');
    offer = baseOffer();
  });
});

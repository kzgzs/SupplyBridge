// SupplyBridge (c) 2026 www.djkz.top | 开发者: 微信 XTZDDJ / QQ 248197309 / admin@djkz.top
// REBUILT (Route B) — 依据 integrations/alibaba-order-preview.service.ts（镜像原件，第43/48阶段）。原文件事故清零。
// 实库 + 桩目录/预览客户端 + 真实账号路由验证：预览成功/库存不足/过期/规格失效/利润/限价/模式守卫/上下文校验。
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PrismaClient, Prisma } from '@prisma/client';
import { randomBytes } from 'node:crypto';
import { ForbiddenException } from '@nestjs/common';
import { AlibabaOrderPreviewService } from '../src/integrations/alibaba-order-preview.service';
import { AlibabaAccountRouter } from '../src/integrations/alibaba-account-router.service';
import { known, type AlibabaOfferDetail } from '../src/integrations/alibaba-catalog.types';

const prisma = new PrismaClient();
const D = (v: string) => new Prisma.Decimal(v);
const suffix = `${Date.now()}-${randomBytes(2).toString('hex')}`;
const ids: Record<string, string> = {};
const OFFER_ID = `offer-${suffix}`;
function baseOffer(): AlibabaOfferDetail {
  return { offerId: OFFER_ID, openOfferId: null, title: '商品', imageUrl: null, status: 'published', attributes: {}, minOrderQuantity: known(1), currency: 'CNY', wholesalePrice: known('35'), consignPrice: known('30'), quantityAvailable: known(100), skus: [{ specId: 'spec-1', skuId: 'sku-1', attributes: {}, imageUrl: null, wholesalePrice: known('35'), consignPrice: known('30'), quantityAvailable: known(100) }], observedAt: new Date().toISOString(), source: 'MOCK_1688' };
}
let offer = baseOffer();
let previewResult: unknown = successResult();
function successResult() {
  const now = new Date();
  return { success: true, mode: 'GENERAL', item: { offerId: OFFER_ID, specId: 'spec-1', skuId: 'sku-1', quantity: 2 }, currency: 'CNY', unitPrice: '30', itemsAmount: '60', freightAmount: '0', totalAmount: '60', tradeTerms: [], source: 'MOCK_1688', previewedAt: now.toISOString(), expiresAt: new Date(now.getTime() + 300000).toISOString() };
}
const catalogClient = { source: 'MOCK_1688', getOffer: async () => offer, getOfferSkus: async () => offer.skus } as never;
const previewClient = { previewOrder: async () => previewResult } as never;
const service = new AlibabaOrderPreviewService(prisma as never, {} as never, {} as never, new AlibabaAccountRouter(prisma as never), catalogClient, previewClient);
const user = () => ({ sub: ids.userId, role: 'MERCHANT_ADMIN', tenantId: ids.tenantId }) as never;
const address = { receiverName: '张三', phone: '13800000000', provinceName: '河南省', cityName: '南阳市', districtName: '卧龙区', detailAddress: '某路1号' };
function dto(over: Record<string, unknown> = {}) { return { supplierId: ids.supplierId, productMappingId: ids.mappingId, mode: 'GENERAL', quantity: 2, saleUnitPrice: '50', address, ...over } as never; }

beforeAll(async () => {
  const tenant = await prisma.tenant.create({ data: { name: `Preview-${suffix}`, status: 'ACTIVE' } });
  ids.tenantId = tenant.id;
  const store = await prisma.store.create({ data: { tenantId: tenant.id, platform: 'WOOCOMMERCE', externalId: `st-${suffix}`, name: '商城', webhookSecret: 's' } });
  ids.storeId = store.id;
  const account = await prisma.integrationAccount.create({ data: { tenantId: tenant.id, storeId: store.id, provider: 'ALIBABA_1688', encryptedCredentials: 'enc', status: 'ACTIVE' } });
  ids.accountId = account.id;
  const supplier = await prisma.supplier.create({ data: { tenantId: tenant.id, code: `sup-${suffix}`, name: '供应商', status: 'ACTIVE', settings: { alibaba1688: { accountId: account.id, allowedModes: ['GENERAL', 'FENXIAO'] } } as never } });
  ids.supplierId = supplier.id;
  const sp = await prisma.supplierProduct.create({ data: { tenantId: tenant.id, supplierId: supplier.id, externalProductId: OFFER_ID, title: '供货', costPrice: D('30'), currency: 'CNY', isActive: true } });
  const product = await prisma.product.create({ data: { tenantId: tenant.id, storeId: store.id, externalId: `p-${suffix}`, title: '商品', status: 'ACTIVE', skus: { create: { tenantId: tenant.id, externalSku: `sku-${suffix}`, status: 'ACTIVE' } } }, include: { skus: true } });
  const mapping = await prisma.productMapping.create({ data: { tenantId: tenant.id, skuId: product.skus[0].id, supplierProductId: sp.id, priority: 100, isEnabled: true, externalSpecId: 'spec-1' } });
  ids.mappingId = mapping.id;
  ids.userId = randomBytes(16).toString('hex');
});
afterAll(async () => {
  const t = ids.tenantId;
  await prisma.alibabaOrderPreview.deleteMany({ where: { tenantId: t } });
  await prisma.productMapping.deleteMany({ where: { tenantId: t } });
  await prisma.supplierProduct.deleteMany({ where: { tenantId: t } });
  await prisma.productSku.deleteMany({ where: { tenantId: t } });
  await prisma.product.deleteMany({ where: { tenantId: t } });
  await prisma.integrationAccount.deleteMany({ where: { tenantId: t } });
  await prisma.supplier.deleteMany({ where: { tenantId: t } });
  await prisma.store.deleteMany({ where: { tenantId: t } });
  await prisma.tenant.deleteMany({ where: { id: t } });
  await prisma.$disconnect();
});

describe('1688 订单预览', () => {
  it('成功预览落库并冻结账号路由', async () => {
    offer = baseOffer(); previewResult = successResult();
    const rec = await service.preview(user(), dto());
    expect(rec.status).toBe('SUCCESS');
    expect(rec.unitPrice!.equals(D('30'))).toBe(true);
    expect(rec.integrationAccountId).toBe(ids.accountId);
    expect(rec.routedStoreId).toBe(ids.storeId);
    ids.previewId = rec.id;
  });
  it('库存不足 -> FAILED INSUFFICIENT_STOCK', async () => {
    offer = baseOffer(); previewResult = successResult();
    const rec = await service.preview(user(), dto({ quantity: 200 }));
    expect(rec.status).toBe('FAILED');
    expect(rec.errorCode).toBe('INSUFFICIENT_STOCK');
  });
  it('库存过期 -> FAILED INVENTORY_STALE', async () => {
    offer = { ...baseOffer(), observedAt: new Date(Date.now() - 10 * 60 * 1000).toISOString() };
    const rec = await service.preview(user(), dto());
    expect(rec.errorCode).toBe('INVENTORY_STALE');
    offer = baseOffer();
  });
  it('规格失效 -> FAILED SPEC_NOT_FOUND', async () => {
    offer = { ...baseOffer(), skus: [] };
    const rec = await service.preview(user(), dto());
    expect(rec.errorCode).toBe('SPEC_NOT_FOUND');
    offer = baseOffer();
  });
  it('毛利率过低 -> FAILED MARGIN_TOO_LOW', async () => {
    await prisma.productMapping.update({ where: { id: ids.mappingId }, data: { minMarginRate: D('0.9') } });
    offer = baseOffer(); previewResult = successResult();
    const rec = await service.preview(user(), dto());
    expect(rec.errorCode).toBe('MARGIN_TOO_LOW');
    await prisma.productMapping.update({ where: { id: ids.mappingId }, data: { minMarginRate: null } });
  });
  it('超过最高采购价 -> FAILED PURCHASE_PRICE_LIMIT_EXCEEDED', async () => {
    await prisma.productMapping.update({ where: { id: ids.mappingId }, data: { maxPurchasePrice: D('20') } });
    offer = baseOffer(); previewResult = successResult();
    const rec = await service.preview(user(), dto());
    expect(rec.errorCode).toBe('PURCHASE_PRICE_LIMIT_EXCEEDED');
    await prisma.productMapping.update({ where: { id: ids.mappingId }, data: { maxPurchasePrice: null } });
  });
  it('未允许采购模式 -> Forbidden', async () => {
    await prisma.supplier.update({ where: { id: ids.supplierId }, data: { settings: { alibaba1688: { accountId: ids.accountId, allowedModes: ['FENXIAO'] } } as never } });
    await expect(service.preview(user(), dto({ mode: 'GENERAL' }))).rejects.toBeInstanceOf(ForbiddenException);
    await prisma.supplier.update({ where: { id: ids.supplierId }, data: { settings: { alibaba1688: { accountId: ids.accountId, allowedModes: ['GENERAL', 'FENXIAO'] } } as never } });
  });
  it('上下文变化 -> CONTEXT_CHANGED', async () => {
    offer = baseOffer(); previewResult = successResult();
    const res = await service.validate(user(), ids.previewId, dto({ quantity: 5 }));
    expect(res.status).toBe('CONTEXT_CHANGED');
  });
  it('上下文一致且价格不变 -> VALID', async () => {
    offer = baseOffer(); previewResult = successResult();
    const res = await service.validate(user(), ids.previewId, dto());
    expect(res.status).toBe('VALID');
  });
});

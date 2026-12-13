// SupplyBridge (c) 2026 www.djkz.top | 开发者: 微信 XTZDDJ / QQ 248197309 / admin@djkz.top
import { known, type AlibabaOfferDetail } from './alibaba-catalog.types';
import type { MockAlibaba1688CatalogClient } from './mock-alibaba-catalog.client';

// 演示链路商品：仅在「真实采购」开关关闭时使用，供演示租户点通预览/建单全流程。
// 真实开关开启后一律走官方客户端，不读这里。
export const DEMO_ALIBABA_OFFERS: AlibabaOfferDetail[] = [
  {
    offerId: 'EAST-TS-RED',
    openOfferId: null,
    title: '纯棉 T 恤 红 M（演示）',
    imageUrl: null,
    status: 'published',
    attributes: {},
    minOrderQuantity: known(1),
    currency: 'CNY',
    wholesalePrice: known('35.0000'),
    consignPrice: known('30.0000'),
    quantityAvailable: known(500),
    skus: [
      {
        specId: 'SPEC-EAST-RED-M',
        skuId: 'SKU-EAST-RED-M',
        attributes: { 颜色: '红', 尺码: 'M' },
        imageUrl: null,
        wholesalePrice: known('35.0000'),
        consignPrice: known('30.0000'),
        quantityAvailable: known(500),
      },
    ],
    observedAt: new Date().toISOString(),
    source: 'MOCK_1688',
  },
  {
    offerId: 'SOUTH-TS-BLUE',
    openOfferId: null,
    title: '纯棉 T 恤 蓝 M（演示）',
    imageUrl: null,
    status: 'published',
    attributes: {},
    minOrderQuantity: known(1),
    currency: 'CNY',
    wholesalePrice: known('36.5000'),
    consignPrice: known('32.0000'),
    quantityAvailable: known(500),
    skus: [
      {
        specId: 'SPEC-SOUTH-BLUE-M',
        skuId: 'SKU-SOUTH-BLUE-M',
        attributes: { 颜色: '蓝', 尺码: 'M' },
        imageUrl: null,
        wholesalePrice: known('36.5000'),
        consignPrice: known('32.0000'),
        quantityAvailable: known(500),
      },
    ],
    observedAt: new Date().toISOString(),
    source: 'MOCK_1688',
  },
];

export function seedDemoAlibabaCatalog(catalog: MockAlibaba1688CatalogClient): void {
  for (const offer of DEMO_ALIBABA_OFFERS) catalog.seedDemoOffer(offer);
}
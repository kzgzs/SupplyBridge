// SupplyBridge (c) 2026 www.djkz.top | 开发者: 微信 XTZDDJ / QQ 248197309 / admin@djkz.top
import { Injectable } from '@nestjs/common';
import type { AlibabaCatalogClient, AlibabaOfferDetail, AlibabaOfferSku } from './alibaba-catalog.types';

@Injectable()
export class MockAlibaba1688CatalogClient implements AlibabaCatalogClient {
  readonly source = 'MOCK_1688' as const;
  private readonly offers = new Map<string, AlibabaOfferDetail>();
  private readonly demoOfferIds = new Set<string>();

  seedOffer(offer: AlibabaOfferDetail): void {
    this.offers.set(offer.offerId, offer);
  }

  // 演示商品库存视为实时刷新，避免服务运行久了演示预览报库存过期
  seedDemoOffer(offer: AlibabaOfferDetail): void {
    this.demoOfferIds.add(offer.offerId);
    this.seedOffer(offer);
  }

  async getOffer({ offerId }: { offerId: string }): Promise<AlibabaOfferDetail> {
    const offer = this.offers.get(offerId);
    if (!offer) throw new Error(`MOCK 1688 商品不存在或当前无法查询： ${offerId}`);
    const clone = structuredClone(offer);
    if (this.demoOfferIds.has(offerId)) clone.observedAt = new Date().toISOString();
    return clone;
  }

  async getOfferSkus(input: { offerId: string }): Promise<AlibabaOfferSku[]> {
    const offer = await this.getOffer(input);
    return structuredClone(offer.skus);
  }
}

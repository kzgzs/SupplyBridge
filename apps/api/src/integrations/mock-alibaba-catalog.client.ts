// SupplyBridge (c) 2026 www.djkz.top | 开发者: 微信 XTZDDJ / QQ 248197309 / admin@djkz.top
import { Injectable } from '@nestjs/common';
import type { AlibabaCatalogClient, AlibabaOfferDetail, AlibabaOfferSku } from './alibaba-catalog.types';

@Injectable()
export class MockAlibaba1688CatalogClient implements AlibabaCatalogClient {
  readonly source = 'MOCK_1688' as const;
  private readonly offers = new Map<string, AlibabaOfferDetail>();

  seedOffer(offer: AlibabaOfferDetail): void {
    this.offers.set(offer.offerId, offer);
  }

  async getOffer({ offerId }: { offerId: string }): Promise<AlibabaOfferDetail> {
    const offer = this.offers.get(offerId);
    if (!offer) throw new Error(`MOCK 1688 商品不存在或当前无法查询： ${offerId}`);
    return structuredClone(offer);
  }

  async getOfferSkus(input: { offerId: string }): Promise<AlibabaOfferSku[]> {
    const offer = await this.getOffer(input);
    return structuredClone(offer.skus);
  }
}

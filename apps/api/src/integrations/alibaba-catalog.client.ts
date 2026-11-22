// SupplyBridge (c) 2026 www.djkz.top | 开发者: 微信 XTZDDJ / QQ 248197309 / admin@djkz.top
import { Injectable } from '@nestjs/common';
import type { AlibabaCatalogClient, AlibabaOfferDetail, AlibabaOfferSku } from './alibaba-catalog.types';

@Injectable()
export class Alibaba1688CatalogClient implements AlibabaCatalogClient {
  readonly source = 'OFFICIAL_1688' as const;

  async getOffer(): Promise<AlibabaOfferDetail> {
    throw new Error('真实 alibaba.fenxiao.productInfo.get 尚未使用 AppKey、授权令牌和权限完成验证');
  }

  async getOfferSkus(): Promise<AlibabaOfferSku[]> {
    throw new Error('真实 1688 SKU/规格接口尚未使用 AppKey、授权令牌和权限完成验证');
  }
}

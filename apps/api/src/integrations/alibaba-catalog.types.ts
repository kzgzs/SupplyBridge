// SupplyBridge (c) 2026 www.djkz.top | 开发者: 微信 XTZDDJ / QQ 248197309 / admin@djkz.top
export type AlibabaCatalogDataSource = 'MOCK_1688' | 'OFFICIAL_1688';

// KNOWN：官方/Mock 明确给出值（包含真实 0）；NOT_PROVIDED：响应明确没有该字段；UNKNOWN：接口未确认或无法解析。
export type AlibabaField<T> =
  | { readonly state: 'KNOWN'; readonly value: T }
  | { readonly state: 'NOT_PROVIDED' }
  | { readonly state: 'UNKNOWN' };

export const known = <T>(value: T): AlibabaField<T> => ({ state: 'KNOWN', value });
export const notProvided = <T>(): AlibabaField<T> => ({ state: 'NOT_PROVIDED' });
export const unknownField = <T>(): AlibabaField<T> => ({ state: 'UNKNOWN' });

export function knownValue<T>(field: AlibabaField<T>): T | null {
  return field.state === 'KNOWN' ? field.value : null;
}

export interface AlibabaOfferSku {
  specId: string | null;
  skuId: string | null;
  attributes: Record<string, string | null>;
  imageUrl: string | null;
  wholesalePrice: AlibabaField<string>;
  consignPrice: AlibabaField<string>;
  quantityAvailable: AlibabaField<number>;
}

export interface AlibabaOfferDetail {
  offerId: string;
  openOfferId: string | null;
  title: string;
  imageUrl: string | null;
  status: string | null;
  attributes: Record<string, string | null>;
  minOrderQuantity: AlibabaField<number>;
  currency: string;
  wholesalePrice: AlibabaField<string>;
  consignPrice: AlibabaField<string>;
  quantityAvailable: AlibabaField<number>;
  skus: AlibabaOfferSku[];
  observedAt: string;
  source: AlibabaCatalogDataSource;
}

export interface AlibabaCatalogClient {
  readonly source: AlibabaCatalogDataSource;
  getOffer(input: { offerId: string }): Promise<AlibabaOfferDetail>;
  getOfferSkus(input: { offerId: string }): Promise<AlibabaOfferSku[]>;
}

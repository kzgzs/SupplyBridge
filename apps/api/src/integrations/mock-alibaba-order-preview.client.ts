// SupplyBridge (c) 2026 www.djkz.top | 开发者: 微信 XTZDDJ / QQ 248197309 / admin@djkz.top
import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import type {
  RemoteOrderPreviewRequest,
  RemoteOrderPreviewResult,
  RemotePreviewErrorCode,
} from '../connectors/connector-sdk';
import type { AlibabaField, AlibabaOfferDetail } from './alibaba-catalog.types';
import { knownValue } from './alibaba-catalog.types';
import { MockAlibaba1688CatalogClient } from './mock-alibaba-catalog.client';
import type { AlibabaOrderPreviewClient } from './alibaba-order-preview.types';

interface PreviewRule {
  generalAllowed?: boolean;
  fenxiaoSupported?: boolean;
  relationshipActive?: boolean;
  fulfillmentPolicy?: string;
  freight?: AlibabaField<string>;
  discount?: AlibabaField<string>;
}

@Injectable()
export class MockAlibaba1688OrderPreviewClient implements AlibabaOrderPreviewClient {
  readonly source = 'MOCK_1688';
  private readonly rules = new Map<string, PreviewRule>();

  constructor(private readonly catalog: MockAlibaba1688CatalogClient) {}

  seedRule(offerId: string, specId: string, rule: PreviewRule): void {
    this.rules.set(`${offerId}:${specId}`, { ...this.rules.get(`${offerId}:${specId}`), ...rule });
  }

  private failed(
    request: RemoteOrderPreviewRequest,
    errorCode: RemotePreviewErrorCode,
    errorMessage: string,
  ): RemoteOrderPreviewResult {
    const now = new Date();
    return {
      success: false,
      mode: request.mode,
      item: request.item,
      currency: 'CNY',
      tradeTerms: [],
      errorCode,
      errorMessage,
      source: this.source,
      previewedAt: now.toISOString(),
      expiresAt: new Date(now.getTime() + 5 * 60_000).toISOString(),
    };
  }

  private assertAddress(request: RemoteOrderPreviewRequest): boolean {
    const a = request.address;
    return Boolean(a.receiverName && a.phone && a.provinceName && a.cityName && a.districtName && a.detailAddress);
  }

  async previewOrder(request: RemoteOrderPreviewRequest): Promise<RemoteOrderPreviewResult> {
    let offer: AlibabaOfferDetail;
    try {
      offer = await this.catalog.getOffer({ offerId: request.item.offerId });
    } catch {
      return this.failed(request, 'OFFER_NOT_FOUND', 'MOCK 1688 商品不存在或已下架');
    }

    const spec = offer.skus.find((item) => item.specId === request.item.specId);
    if (!spec) return this.failed(request, 'SPEC_NOT_FOUND', 'MOCK 1688 规格不存在或已失效');
    if (!this.assertAddress(request)) return this.failed(request, 'ADDRESS_INVALID', '收货地址不完整');

    const rule = this.rules.get(`${request.item.offerId}:${request.item.specId}`) ?? {};
    const quantityField = spec.quantityAvailable.state === 'KNOWN' ? spec.quantityAvailable : offer.quantityAvailable;
    const minimum = knownValue(offer.minOrderQuantity);
    if (minimum !== null && request.item.quantity < minimum) {
      return this.failed(request, 'BELOW_MIN_ORDER', `采购数量低于起订量 ${minimum}`);
    }
    if (quantityField.state !== 'KNOWN') {
      return this.failed(request, 'INSUFFICIENT_STOCK', '库存未知，不能生成可信预览');
    }
    if (quantityField.value < request.item.quantity) {
      return this.failed(request, 'INSUFFICIENT_STOCK', `库存不足，当前可售 ${quantityField.value}`);
    }

    if (request.mode === 'GENERAL') {
      if (rule.generalAllowed === false) return this.failed(request, 'UNSUPPORTED_MODE', '商品不允许普通批发采购');
      return this.buildSuccess(request, offer, spec.wholesalePrice, rule, ['担保交易', '普通批发']);
    }

    if (rule.fenxiaoSupported === false) return this.failed(request, 'UNSUPPORTED_MODE', '商品不支持分销采购');
    if (rule.relationshipActive === false) {
      return this.failed(request, 'FENXIAO_RELATIONSHIP_MISSING', '不存在有效代销关系');
    }
    return this.buildSuccess(request, offer, spec.consignPrice, rule, ['担保交易', '分销代销']);
  }

  private buildSuccess(
    request: RemoteOrderPreviewRequest,
    offer: AlibabaOfferDetail,
    unitField: AlibabaField<string>,
    rule: PreviewRule,
    tradeTerms: string[],
  ): RemoteOrderPreviewResult {
    if (unitField.state !== 'KNOWN') return this.failed(request, 'UNKNOWN_PRICE', '采购价格未知，不能按零元预览');
    const freight = rule.freight ?? { state: 'KNOWN' as const, value: '8.0000' };
    if (freight.state !== 'KNOWN') return this.failed(request, 'UNKNOWN_FREIGHT', '运费未知，不能生成预计总金额');
    const discount = rule.discount ?? { state: 'KNOWN' as const, value: '0.0000' };
    if (discount.state !== 'KNOWN') return this.failed(request, 'UNKNOWN_PRICE', '优惠金额未知，不能生成预计总金额');

    const unit = new Prisma.Decimal(unitField.value);
    const freightAmount = new Prisma.Decimal(freight.value);
    const discountAmount = new Prisma.Decimal(discount.value);
    const itemsAmount = unit.mul(request.item.quantity);
    const totalAmount = itemsAmount.plus(freightAmount).minus(discountAmount);
    const observed = new Date(offer.observedAt);
    const expiresAt = new Date(Math.min(Date.now() + 5 * 60_000, observed.getTime() + 5 * 60_000));
    return {
      success: true,
      mode: request.mode,
      item: request.item,
      currency: offer.currency,
      unitPrice: unit.toFixed(4),
      itemsAmount: itemsAmount.toFixed(4),
      freightAmount: freightAmount.toFixed(4),
      discountAmount: discountAmount.toFixed(4),
      totalAmount: totalAmount.toFixed(4),
      tradeTerms,
      fulfillmentPolicy: rule.fulfillmentPolicy ?? 'MOCK_STANDARD_FULFILLMENT',
      source: this.source,
      previewedAt: new Date().toISOString(),
      expiresAt: expiresAt.toISOString(),
      // 第四十四阶段：MOCK 链路只能产出 MOCK_TEST 模拟资格，显式标注非官方验证，
      // 采购执行器据此放行 MOCK 流程；真实链路没有任何代码路径能产出 OFFICIAL_VERIFIED。
      ...(request.mode === 'FENXIAO'
        ? {
            fenxiaoRelationship: {
              active: true,
              qualification: 'MOCK_TEST' as const,
              evidenceSource: 'MOCK_1688_ORDER_PREVIEW',
              verifiedAt: null,
            },
          }
        : {}),
    };
  }
}

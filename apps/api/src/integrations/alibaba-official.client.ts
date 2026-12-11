// SupplyBridge (c) 2026 www.djkz.top | 开发者: 微信 XTZDDJ / QQ 248197309 / admin@djkz.top
import { Injectable } from '@nestjs/common';
import type { IntegrationAccount } from '@prisma/client';
import { ConnectorError } from '../connectors/connector-sdk';
import type {
  RemoteOfferDetail,
  RemoteOfferSku,
  RemoteOrderPreviewRequest,
  RemoteOrderPreviewResult,
  RemotePreviewAddress,
  ShipmentRecord,
  SupplierOrderRecord,
} from '../connectors/connector-sdk';
import { CredentialCryptoService } from './credential-crypto.service';
import type { StoredOAuthCredentials } from './alibaba-oauth.types';
import { buildAopUrlPath, signAopRequest } from '../connectors/official-alibaba-1688.connector';

type JsonObject = Record<string, any>;

export interface AlibabaOfficialOrderQuery {
  outOrderId?: string;
  orderId?: string;
}

export function alibabaLiveEnabled(settings: unknown): boolean {
  if (!settings || typeof settings !== 'object' || Array.isArray(settings)) return false;
  const value = (settings as Record<string, unknown>).alibaba1688;
  return Boolean(value && typeof value === 'object' && !Array.isArray(value)
    && (value as Record<string, unknown>).liveProcurementEnabled === true);
}

/** WooCommerce/预览地址统一转换为 fastCreateOrder / createOrder.preview 官方结构。 */
export function toOfficialAddress(input: RemotePreviewAddress | Record<string, unknown>): JsonObject {
  const a = input as Record<string, unknown>;
  const receiverName = String(a.receiverName ?? a.name ?? '').trim();
  const phone = String(a.phone ?? a.mobile ?? '').trim();
  const provinceName = String(a.provinceName ?? a.province ?? '').trim();
  const cityName = String(a.cityName ?? a.city ?? '').trim();
  const districtName = String(a.districtName ?? a.district ?? a.area ?? '').trim();
  const detailAddress = String(a.detailAddress ?? a.address ?? '').trim();
  if (!receiverName || !phone || !provinceName || !cityName || !districtName || !detailAddress) {
    throw ConnectorError.invalidRequest('真实 1688 采购需要完整收货人、电话、省、市、区县和详细地址，请更新 WP 插件并重新同步订单');
  }
  return {
    fullName: receiverName,
    mobile: phone,
    phone,
    provinceText: provinceName,
    cityText: cityName,
    areaText: districtName,
    townText: String(a.townName ?? a.town ?? ''),
    address: detailAddress,
    postCode: String(a.postcode ?? a.postCode ?? ''),
  };
}

function moneyFromCents(value: unknown): string | undefined {
  const n = Number(value);
  return Number.isFinite(n) ? (n / 100).toFixed(4) : undefined;
}

function decimal(value: unknown): string | undefined {
  if (value === null || value === undefined || value === '') return undefined;
  const n = Number(value);
  return Number.isFinite(n) ? String(value) : undefined;
}

function catalogField(value: unknown): { state: 'KNOWN'; value: string } | { state: 'UNKNOWN' } {
  const parsed = decimal(value);
  return parsed === undefined ? { state: 'UNKNOWN' } : { state: 'KNOWN', value: parsed };
}

function numberField(value: unknown): { state: 'KNOWN'; value: number } | { state: 'UNKNOWN' } {
  const n = Number(value);
  return value === null || value === undefined || value === '' || !Number.isFinite(n)
    ? { state: 'UNKNOWN' }
    : { state: 'KNOWN', value: n };
}

function unwrapProduct(payload: JsonObject): JsonObject {
  return payload.productInfo ?? payload.result?.productInfo ?? payload.result ?? payload.data ?? {};
}

/** 1688 订单号常超过 JS 安全整数，必须从原始 JSON 文本提取，禁止 Number 转换。 */
export function extractOrderId(rawText: string): string | null {
  const match = rawText.match(/"(?:idOfStr|orderId)"\s*:\s*(?:"(\d+)"|(\d+))/);
  return match?.[1] ?? match?.[2] ?? null;
}

export function mapOfficialOrderStatus(value: unknown): SupplierOrderRecord['status'] {
  const status = String(value ?? '').toLowerCase();
  if (status.includes('cancel') || status.includes('close')) return 'CANCELLED';
  if (status.includes('reject') || status.includes('refund')) return 'REJECTED';
  if (status.includes('waitbuyerreceive') || status.includes('send') || status.includes('ship')) return 'SHIPPED';
  if (status.includes('success') || status.includes('finish') || status.includes('complete')) return 'RECEIVED';
  if (status.includes('waitsellersend') || status.includes('accept')) return 'ACCEPTED';
  return 'RECEIVED';
}

@Injectable()
export class AlibabaOfficialClient {
  readonly source = 'OFFICIAL_1688';

  constructor(private readonly crypto: CredentialCryptoService) {}

  credentials(account: IntegrationAccount): StoredOAuthCredentials & { appSecret: string } {
    let stored: StoredOAuthCredentials & { appSecret?: string };
    try {
      stored = JSON.parse(this.crypto.decrypt(account.encryptedCredentials));
    } catch {
      throw ConnectorError.unauthorized('1688 凭据解密失败，请重新添加账号');
    }
    const appSecret = stored.appSecret
      || (stored.appKey === process.env.ALIBABA_1688_APP_KEY ? process.env.ALIBABA_1688_APP_SECRET : undefined);
    if (!stored.appKey || !appSecret || !stored.accessToken) {
      throw ConnectorError.unauthorized('1688 账号缺少 AppKey、AppSecret 或 accessToken');
    }
    return { ...stored, appSecret };
  }

  private async call(account: IntegrationAccount, namespace: string, apiName: string, params: Record<string, string>) {
    const c = this.credentials(account);
    const urlPath = buildAopUrlPath(namespace, apiName, c.appKey);
    const signed = {
      ...params,
      access_token: c.accessToken,
      _aop_timestamp: Date.now().toString(),
    };
    const body = new URLSearchParams({
      ...signed,
      _aop_signature: signAopRequest(urlPath, signed, c.appSecret),
    });
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 15_000);
    let response: Response;
    try {
      response = await fetch(`https://gw.open.1688.com${urlPath}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body,
        signal: controller.signal,
      });
    } catch (error) {
      if (error instanceof Error && error.name === 'AbortError') throw ConnectorError.timeout('1688 官方接口请求超时');
      throw ConnectorError.network('无法连接 1688 官方接口');
    } finally {
      clearTimeout(timer);
    }
    const rawText = await response.text();
    if (response.status === 401 || response.status === 403) throw ConnectorError.unauthorized();
    if (response.status === 429) throw ConnectorError.rateLimited();
    if (!response.ok) throw ConnectorError.system(`1688 官方接口 HTTP ${response.status}`);
    let payload: JsonObject;
    try {
      payload = JSON.parse(rawText) as JsonObject;
    } catch {
      throw ConnectorError.system('1688 官方接口返回了无法解析的响应');
    }
    const errorCode = payload.error_code ?? payload.errorCode;
    const errorMessage = payload.error_message ?? payload.errorMessage ?? payload.errorMsg;
    if (errorCode || errorMessage) {
      const text = `${errorCode ?? ''} ${errorMessage ?? ''}`;
      if (/token|unauthor|签名|signature/i.test(text)) throw ConnectorError.unauthorized(`1688 拒绝请求：${errorMessage ?? errorCode}`);
      if (/permission|权限|solution|解决方案|订购/i.test(text)) throw ConnectorError.requiresManual(`1688 权限未开通：${errorMessage ?? errorCode}`);
      throw ConnectorError.invalidRequest(`1688 接口错误：${errorMessage ?? errorCode}`);
    }
    return { payload, rawText };
  }

  async test(account: IntegrationAccount, offerId: string): Promise<{ checkedAt: string; offerId: string; title: string }> {
    const offer = await this.getOffer(account, offerId);
    if (!offer.title) throw ConnectorError.invalidRequest('1688 商品详情未返回标题，远程验证未通过');
    return { checkedAt: new Date().toISOString(), offerId: offer.offerId, title: offer.title };
  }

  async getOffer(account: IntegrationAccount, offerId: string): Promise<RemoteOfferDetail> {
    if (!/^\d{5,25}$/.test(offerId)) throw ConnectorError.invalidRequest('1688 商品 ID 必须是纯数字');
    const { payload } = await this.call(account, 'com.alibaba.fenxiao', 'alibaba.fenxiao.productInfo.get', { offerId });
    if (payload.success === false) throw ConnectorError.invalidRequest(`1688 商品查询失败：${payload.errorMsg ?? payload.errorCode ?? '未知错误'}`);
    const p = unwrapProduct(payload);
    if (!p || (!p.subject && !p.offerId && !p.productId)) throw ConnectorError.invalidRequest('1688 未返回商品详情，请检查商品 ID、授权和解决方案权限');
    const sale = p.productSaleInfo ?? {};
    const images = Array.isArray(p.productImage?.images) ? p.productImage.images : [];
    const attributes = Object.fromEntries((Array.isArray(p.productAttribute) ? p.productAttribute : [])
      .map((item: JsonObject) => [String(item.attributeName ?? item.name ?? ''), String(item.value ?? item.attributeValue ?? '')]));
    const price = sale.priceRangeList?.[0]?.price ?? p.price ?? p.wholesalePrice;
    const skus = this.mapSkus(p);
    return {
      offerId: String(p.offerId ?? p.productId ?? offerId),
      openOfferId: p.openOfferId ? String(p.openOfferId) : null,
      title: String(p.subject ?? p.title ?? ''),
      imageUrl: images[0] ? String(images[0]) : null,
      status: p.status ? String(p.status) : null,
      attributes,
      minOrderQuantity: numberField(p.minOrderQuantity ?? sale.minOrderQuantity),
      currency: 'CNY',
      wholesalePrice: catalogField(price),
      consignPrice: catalogField(p.consignPrice ?? sale.consignPrice ?? price),
      quantityAvailable: numberField(sale.amountOnSale ?? p.amountOnSale),
      skus,
      observedAt: new Date().toISOString(),
      source: this.source,
    };
  }

  private mapSkus(product: JsonObject): RemoteOfferSku[] {
    const list = Array.isArray(product.productSkuInfos) ? product.productSkuInfos : [];
    return list.map((sku: JsonObject) => ({
      specId: sku.specId ? String(sku.specId) : null,
      skuId: sku.skuId !== undefined && sku.skuId !== null ? String(sku.skuId) : null,
      attributes: Object.fromEntries((Array.isArray(sku.skuAttributes) ? sku.skuAttributes : [])
        .map((a: JsonObject) => [String(a.attributeName ?? a.name ?? ''), String(a.value ?? '')])),
      imageUrl: sku.skuImageUrl ?? sku.skuAttributes?.find((a: JsonObject) => a.skuImageUrl)?.skuImageUrl ?? null,
      wholesalePrice: catalogField(sku.price ?? sku.wholesalePrice),
      consignPrice: catalogField(sku.consignPrice ?? sku.price),
      quantityAvailable: numberField(sku.amountOnSale ?? sku.quantityAvailable),
    }));
  }

  async previewOrder(account: IntegrationAccount, request: RemoteOrderPreviewRequest): Promise<RemoteOrderPreviewResult> {
    const now = new Date();
    const base = {
      mode: request.mode,
      item: request.item,
      currency: 'CNY',
      tradeTerms: [] as string[],
      source: this.source,
      previewedAt: now.toISOString(),
      expiresAt: new Date(now.getTime() + 5 * 60_000).toISOString(),
    };
    try {
      const { payload } = await this.call(account, 'com.alibaba.trade', 'alibaba.createOrder.preview', {
        flow: request.mode === 'FENXIAO' ? 'saleproxy' : 'general',
        addressParam: JSON.stringify(toOfficialAddress(request.address)),
        cargoParamList: JSON.stringify([{ offerId: request.item.offerId, specId: request.item.specId, quantity: request.item.quantity }]),
      });
      const rows = Array.isArray(payload.orderPreviewResuslt) ? payload.orderPreviewResuslt : [];
      const row = rows[0];
      if (payload.success === false || !row || row.status === false) {
        return { ...base, success: false, errorCode: 'PROVIDER_REJECTED', errorMessage: String(payload.errorMsg ?? payload.errorCode ?? '1688 未返回可用订单预览') };
      }
      const cargo = Array.isArray(row.cargoList) ? row.cargoList[0] : undefined;
      const unitPrice = moneyFromCents(cargo?.finalUnitPrice);
      const totalAmount = moneyFromCents(row.sumPayment);
      if (!unitPrice || !totalAmount) {
        return { ...base, success: false, errorCode: 'UNKNOWN_PRICE', errorMessage: '1688 预览未返回可确认的单价或总价' };
      }
      return {
        ...base,
        success: true,
        unitPrice,
        itemsAmount: moneyFromCents(row.sumPaymentNoCarriage),
        freightAmount: moneyFromCents(row.sumCarriage) ?? '0.0000',
        discountAmount: '0.0000',
        totalAmount,
        tradeTerms: Array.isArray(row.tradeModeNameList) ? row.tradeModeNameList.map(String) : [],
        fulfillmentPolicy: String(row.flowFlag ?? request.mode),
        ...(request.mode === 'FENXIAO' ? {
          fenxiaoRelationship: {
            active: true,
            qualification: 'OFFICIAL_VERIFIED' as const,
            evidenceSource: 'OFFICIAL_1688_ORDER_PREVIEW',
            verifiedAt: now.toISOString(),
          },
        } : {}),
      };
    } catch (error) {
      const e = error instanceof Error ? error : new Error('1688 预览失败');
      return { ...base, success: false, errorCode: 'PROVIDER_REJECTED', errorMessage: e.message };
    }
  }

  async createOrder(account: IntegrationAccount, input: {
    outOrderId: string;
    mode: 'GENERAL' | 'FENXIAO';
    address: RemotePreviewAddress | Record<string, unknown>;
    items: Array<{ offerId: string; specId: string; quantity: number }>;
  }): Promise<SupplierOrderRecord> {
    if (!input.items.length) throw ConnectorError.invalidRequest('真实采购单缺少商品明细');
    const { payload, rawText } = await this.call(account, 'com.alibaba.trade', 'alibaba.trade.fastCreateOrder', {
      flow: input.mode === 'FENXIAO' ? 'saleproxy' : 'general',
      outOrderId: input.outOrderId,
      message: `SupplyBridge ${input.outOrderId}`.slice(0, 500),
      addressParam: JSON.stringify(toOfficialAddress(input.address)),
      cargoParamList: JSON.stringify(input.items.map((i) => ({ offerId: i.offerId, specId: i.specId, quantity: i.quantity }))),
    });
    const orderId = extractOrderId(rawText);
    if (payload.success === false || !orderId) {
      throw ConnectorError.invalidRequest(`1688 建单失败：${payload.message ?? payload.errorMsg ?? payload.code ?? '未返回订单号'}`);
    }
    return {
      supplierOrderNumber: orderId,
      status: mapOfficialOrderStatus(payload.result?.status ?? 'waitbuyerpay'),
      createdAt: new Date().toISOString(),
    };
  }

  async getOrder(account: IntegrationAccount, query: AlibabaOfficialOrderQuery): Promise<SupplierOrderRecord | null> {
    if (query.outOrderId) {
      const { payload, rawText } = await this.call(account, 'com.alibaba.trade', 'alibaba.trade.getBuyerOrderList', {
        outOrderId: query.outOrderId,
        page: '1',
        pageSize: '20',
      });
      const rows = Array.isArray(payload.result) ? payload.result : [];
      if (!rows.length) return null;
      const base = rows[0].baseInfo ?? {};
      const orderId = extractOrderId(rawText);
      if (!orderId) throw ConnectorError.system('1688 查单返回了无法安全读取的订单号');
      return {
        supplierOrderNumber: orderId,
        status: mapOfficialOrderStatus(base.status),
        createdAt: new Date().toISOString(),
      };
    }
    if (!query.orderId) throw ConnectorError.invalidRequest('查单需要订单号或外部订单号');
    return this.getOrderById(account, query.orderId);
  }

  private async getOrderById(account: IntegrationAccount, orderId: string): Promise<SupplierOrderRecord | null> {
    const { payload, rawText } = await this.call(account, 'com.alibaba.trade', 'alibaba.trade.get.buyerView', {
      webSite: '1688', orderId,
    });
    const base = payload.result?.baseInfo;
    if (!base) return null;
    return {
      supplierOrderNumber: base.idOfStr ? String(base.idOfStr) : extractOrderId(rawText) ?? orderId,
      status: mapOfficialOrderStatus(base.status),
      createdAt: new Date().toISOString(),
    };
  }

  async fetchShipment(account: IntegrationAccount, orderId: string): Promise<ShipmentRecord> {
    const { payload } = await this.call(account, 'com.alibaba.logistics', 'alibaba.trade.getLogisticsTraceInfo.buyerView', {
      webSite: '1688', orderId,
    });
    const trace = Array.isArray(payload.logisticsTrace) ? payload.logisticsTrace[0] : null;
    const trackingNumber = trace?.logisticsBillNo ?? trace?.mailNo;
    if (!trackingNumber) throw ConnectorError.system('1688 尚未返回运单号');
    const steps = Array.isArray(trace.logisticsSteps) ? trace.logisticsSteps : [];
    const last = steps[steps.length - 1];
    const remark = String(last?.remark ?? '');
    return {
      carrier: String(trace.logisticsCompanyName ?? trace.logisticsCompany ?? trace.companyName ?? ''),
      trackingNumber: String(trackingNumber),
      status: /签收/.test(remark) ? 'DELIVERED' : steps.length > 1 ? 'IN_TRANSIT' : 'SHIPPED',
      shippedAt: steps[0]?.acceptTime ? String(steps[0].acceptTime) : undefined,
      deliveredAt: /签收/.test(remark) && last?.acceptTime ? String(last.acceptTime) : undefined,
    };
  }
}

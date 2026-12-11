// SupplyBridge (c) 2026 www.djkz.top | 开发者: 微信 XTZDDJ / QQ 248197309 / admin@djkz.top
import { createHmac } from 'node:crypto';
import {
  ConnectorError,
  executeConnectorOperation,
  type ConnectorOperationResult,
  type ConnectorTestResult,
  type CreateSupplierOrderInput,
  type PurchaseOrderExistenceRecord,
  type RemoteInventory,
  type ShipmentRecord,
  type SupplierConnector,
  type SupplierConnectorCapabilities,
  type SupplierOrderRecord,
} from './connector-sdk';

/** 第八十四阶段：1688 开放平台官方连接器适配器。
 *  - 采用开放平台 param2/1 协议：URL 路径 /openapi/param2/1/<namespace>/<apiName>/<appKey>，
 *    业务参数 + access_token + _aop_timestamp 参与签名，_aop_signature = HMAC-SHA1(urlPath + 排序拼接参数, appSecret) 大写 hex。
 *  - 凭据缺失时能力标记 unverified、操作失败关闭（UNAUTHORIZED），绝不静默降级到 mock。
 *  - 字段映射以官方文档为准，商用前需联调；本适配器提供签名/传输/错误归一/能力门控的可测内核。
 */
export interface Official1688Credentials {
  appKey: string;
  appSecret: string;
  accessToken: string;
  gateway?: string;
}

/** 纯函数：_aop_signature。官方签名因子从 param2 开始，不包含 /openapi/ 前缀。 */
export function signAopRequest(urlPath: string, params: Record<string, string>, appSecret: string): string {
  const signaturePath = urlPath.replace(/^\/openapi\//, '');
  const sorted = Object.keys(params).sort().map((k) => `${k}${params[k]}`).join('');
  return createHmac('sha1', appSecret).update(signaturePath + sorted).digest('hex').toUpperCase();
}

export function buildAopUrlPath(namespace: string, apiName: string, appKey: string): string {
  return `/openapi/param2/1/${namespace}/${apiName}/${appKey}`;
}

const SUPPORTED: { status: 'supported' } = { status: 'supported' };
const UNVERIFIED: { status: 'unverified'; reason: string } = { status: 'unverified', reason: '缺少官方凭据，未联调' };

export class OfficialAlibaba1688Connector implements SupplierConnector {
  constructor(private readonly creds: Official1688Credentials | null, private readonly getTimeout = () => 15_000) {}

  private get ready(): boolean {
    return Boolean(this.creds?.appKey && this.creds?.appSecret && this.creds?.accessToken);
  }

  describeCapabilities(): SupplierConnectorCapabilities {
    const cap = this.ready ? SUPPORTED : UNVERIFIED;
    return {
      idempotentCreate: false,
      authorize: cap,
      testConnection: cap,
      createPurchaseOrder: cap,
      getPurchaseOrderStatus: cap,
      purchaseOrderExists: cap,
      queryInventory: cap,
      cancelPurchaseOrder: this.ready ? SUPPORTED : UNVERIFIED,
      fetchShipment: cap,
    };
  }

  private async callApi<T>(namespace: string, apiName: string, params: Record<string, string>): Promise<T> {
    if (!this.ready) throw ConnectorError.unauthorized('1688 官方凭据缺失');
    const c = this.creds!;
    const gateway = c.gateway ?? 'https://gw.open.1688.com';
    const urlPath = buildAopUrlPath(namespace, apiName, c.appKey);
    const signed: Record<string, string> = { ...params, access_token: c.accessToken, _aop_timestamp: Date.now().toString() };
    const signature = signAopRequest(urlPath, signed, c.appSecret);
    const body = new URLSearchParams({ ...signed, _aop_signature: signature });
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.getTimeout());
    try {
      const res = await fetch(gateway + urlPath, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body, signal: controller.signal });
      if (res.status === 401 || res.status === 403) throw ConnectorError.unauthorized();
      if (res.status === 429) throw ConnectorError.rateLimited();
      if (!res.ok) throw ConnectorError.system(`1688 HTTP ${res.status}`);
      const json = (await res.json()) as Record<string, unknown>;
      if (json.error_code || json.errorCode) throw ConnectorError.system(String(json.error_message ?? json.errorMessage ?? json.error_code));
      return json as T;
    } catch (e) {
      if (e instanceof ConnectorError) throw e;
      if (e instanceof Error && e.name === 'AbortError') throw ConnectorError.timeout();
      throw ConnectorError.network();
    } finally {
      clearTimeout(timer);
    }
  }

  testConnection(input: { tenantId: string; supplierId: string }): Promise<ConnectorOperationResult<ConnectorTestResult>> {
    return executeConnectorOperation(async () => {
      await this.callApi('system', 'currentTime', {});
      return { checkedAt: new Date().toISOString() };
    });
  }

  createPurchaseOrder(input: CreateSupplierOrderInput): Promise<ConnectorOperationResult<SupplierOrderRecord>> {
    return executeConnectorOperation(async () => {
      if (!input.mode) throw ConnectorError.invalidRequest('官方建单必须显式采购模式');
      const json = await this.callApi<{ orderId?: string; status?: string }>('trade', 'createCrossOrder', {
        idempotencyKey: input.idempotencyKey,
        mode: input.mode,
        cargoList: JSON.stringify(input.items.map((i) => ({ offerId: i.supplierProductId, quantity: i.quantity, unitPrice: i.costPrice }))),
      });
      if (!json.orderId) throw ConnectorError.system('官方建单未返回单号');
      return { supplierOrderNumber: String(json.orderId), status: 'ACCEPTED', createdAt: new Date().toISOString() };
    });
  }

  getPurchaseOrderStatus(idempotencyKey: string): Promise<ConnectorOperationResult<SupplierOrderRecord>> {
    return executeConnectorOperation(async () => {
      const json = await this.callApi<{ orderId?: string; status?: string }>('trade', 'getBuyerView', { orderId: idempotencyKey });
      if (!json.orderId) throw ConnectorError.system('官方查单未返回单号');
      return { supplierOrderNumber: String(json.orderId), status: mapStatus(json.status), createdAt: new Date().toISOString() };
    });
  }

  purchaseOrderExists(idempotencyKey: string): Promise<ConnectorOperationResult<PurchaseOrderExistenceRecord>> {
    return executeConnectorOperation(async () => {
      try {
        const json = await this.callApi<{ orderId?: string; status?: string }>('trade', 'getBuyerView', { orderId: idempotencyKey });
        if (!json.orderId) return { exists: false, reason: 'NOT_FOUND', checkedAt: new Date().toISOString() };
        return { exists: true, supplierOrderNumber: String(json.orderId), status: mapStatus(json.status), checkedAt: new Date().toISOString() };
      } catch (e) {
        if (e instanceof ConnectorError && e.code === 'SYSTEM_ERROR') return { exists: false, reason: 'TEMPORARILY_NOT_FOUND', checkedAt: new Date().toISOString() };
        throw e;
      }
    });
  }

  queryInventory(supplierProductId: string): Promise<ConnectorOperationResult<RemoteInventory>> {
    return executeConnectorOperation(async () => {
      const json = await this.callApi<{ amountOnSale?: number }>('product', 'getOfferDetail', { offerId: supplierProductId });
      return { supplierProductId, quantity: Number(json.amountOnSale ?? 0), observedAt: new Date().toISOString() };
    });
  }

  cancelPurchaseOrder(input: { idempotencyKey: string; reason?: string }): Promise<ConnectorOperationResult<never>> {
    return executeConnectorOperation(async () => {
      await this.callApi('trade', 'cancelOrder', { orderId: input.idempotencyKey, reason: input.reason ?? '' });
      return undefined as never;
    });
  }

  fetchShipment(input: { idempotencyKey: string }): Promise<ConnectorOperationResult<ShipmentRecord>> {
    return executeConnectorOperation(async () => {
      const json = await this.callApi<{ logisticsCompany?: string; logisticsBillNo?: string }>('trade', 'getLogistics', { orderId: input.idempotencyKey });
      if (!json.logisticsBillNo) throw ConnectorError.system('官方未返回运单号');
      return { carrier: String(json.logisticsCompany ?? ''), trackingNumber: String(json.logisticsBillNo), status: 'SHIPPED' };
    });
  }
}

function mapStatus(s?: string): SupplierOrderRecord['status'] {
  const v = (s ?? '').toLowerCase();
  if (v.includes('cancel')) return 'CANCELLED';
  if (v.includes('reject')) return 'REJECTED';
  if (v.includes('ship') || v.includes('send')) return 'SHIPPED';
  if (v.includes('success') || v.includes('finish')) return 'RECEIVED';
  return 'ACCEPTED';
}
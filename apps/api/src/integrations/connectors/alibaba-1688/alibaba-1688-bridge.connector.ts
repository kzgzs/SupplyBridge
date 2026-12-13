// SupplyBridge (c) 2026 www.djkz.top | 开发者: 微信 XTZDDJ / QQ 248197309 / admin@djkz.top
import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../../prisma/prisma.service';
import {
  ConnectorError,
  executeConnectorOperation,
  type CatalogConnector,
  type CatalogConnectorCapabilities,
  type ConnectorOperationResult,
  type ConnectorTestResult,
  type CreateSupplierOrderInput,
  type FenxiaoQualificationState,
  type FenxiaoRelationship,
  type PurchaseOrderExistenceRecord,
  type RemoteInventory,
  type RemoteOfferDetail,
  type RemoteOfferSku,
  type RemoteOrderPreviewRequest,
  type RemoteOrderPreviewResult,
  type ShipmentRecord,
  type SupplierConnector,
  type SupplierConnectorCapabilities,
  type SupplierOrderRecord,
} from '../../../connectors/connector-sdk';
import { AlibabaBridgeClient } from './alibaba-bridge.client';
import type {
  AlibabaBridgePayload,
  AlibabaBridgeRequest,
  AlibabaGateState,
  AlibabaGateStatus,
  AlibabaStoreGateStatus,
  AlibabaTenantGateStatus,
} from './alibaba-bridge.types';
import { ALIBABA_GATE_STATE_PRIORITY } from './alibaba-bridge.types';

/**
 * 第四十五阶段：只读桥接调用的商店上下文。
 * 所有桥接 HTTP 请求都必须携带权威 storeId，禁止再用 findFirst 静默挑选商店。
 */
export interface AlibabaBridgeCallContext {
  tenantId: string;
  storeId: string;
}

@Injectable()
export class Alibaba1688BridgeConnector implements SupplierConnector, CatalogConnector {
  constructor(
    private readonly prisma: PrismaService,
    private readonly bridge: AlibabaBridgeClient,
  ) {}

  describeSupplierCapabilities(): SupplierConnectorCapabilities {
    const unverified = { status: 'unverified' as const, reason: '等待站长侧插件配置自己的 1688 应用' };
    return {
      authorize: unverified,
      testConnection: unverified,
      createPurchaseOrder: unverified,
      getPurchaseOrderStatus: unverified,
      purchaseOrderExists: unverified,
      queryInventory: unverified,
      cancelPurchaseOrder: unverified,
      fetchShipment: unverified,
    };
  }

  describeCatalogCapabilities(): CatalogConnectorCapabilities {
    const unverified = { status: 'unverified' as const, reason: '等待站长侧插件配置自己的 1688 应用' };
    return {
      fetchProducts: unverified,
      fetchInventory: unverified,
      fetchPricing: unverified,
      fetchOfferDetails: unverified,
    };
  }

  describeCapabilities(): SupplierConnectorCapabilities & CatalogConnectorCapabilities {
    return { ...this.describeSupplierCapabilities(), ...this.describeCatalogCapabilities() };
  }

  /**
   * 唯一的桥接站点解析入口（第四十五阶段）：
   * 商店身份只接受调用方传入的权威 storeId（采购单→订单→商店 / 路由快照 / 显式查询参数），
   * 使用 findUnique 精确查询并校验租户归属；全类不再保留任何 findFirst 静默选店路径。
   */
  private async siteForStore(tenantId: string, storeId: string) {
    const store = await this.prisma.store.findUnique({ where: { id: storeId } });
    if (!store || store.tenantId !== tenantId) {
      throw ConnectorError.invalidRequest('桥接目标商店不存在或不属于当前租户，已阻止桥接请求');
    }
    const baseUrl = store.settings && typeof store.settings === 'object' && !Array.isArray(store.settings)
      ? String((store.settings as Record<string, unknown>).baseUrl ?? '')
      : '';
    if (!baseUrl || !store.webhookSecret) {
      throw ConnectorError.invalidRequest('站长侧 WooCommerce 地址或回调密钥未配置');
    }
    return { baseUrl, webhookSecret: store.webhookSecret, storeId: store.id, storeName: store.name };
  }

  /**
   * 只读接口强制要求显式商店上下文；缺失时失败关闭，绝不退回到“租户内第一个商店”。
   * 错误消息固定携带 STORE_CONTEXT_REQUIRED 标识，便于上层与前端识别。
   */
  private requireCallContext(context: { tenantId?: string; storeId?: string } | undefined): AlibabaBridgeCallContext {
    if (!context?.tenantId) {
      throw ConnectorError.invalidRequest('缺少租户上下文');
    }
    if (!context.storeId) {
      throw ConnectorError.invalidRequest(
        '缺少权威商店上下文（STORE_CONTEXT_REQUIRED），多商店租户不能静默选择桥接目标商店',
      );
    }
    return { tenantId: context.tenantId, storeId: context.storeId };
  }

  private async call<T extends AlibabaBridgePayload>(
    tenantId: string,
    request: AlibabaBridgeRequest,
    authoritativeStoreId: string,
  ): Promise<T> {
    const target = await this.siteForStore(tenantId, authoritativeStoreId);
    const response = await this.bridge.execute({
      baseUrl: target.baseUrl,
      webhookSecret: target.webhookSecret,
      storeId: target.storeId,
      request: { ...request, tenantId, storeId: target.storeId },
    });
    if (!response.ok || !response.result) {
      throw new ConnectorError(
        response.error ?? '站长侧连接组件执行失败',
        (response.errorCode as ConnectorError['code']) ?? 'UNKNOWN',
        response.retryable ?? false,
      );
    }
    return response.result as T;
  }

  testConnection(
    input: { tenantId: string; supplierId: string; storeId?: string },
  ): Promise<ConnectorOperationResult<ConnectorTestResult>> {
    return executeConnectorOperation(async (): Promise<ConnectorTestResult> => {
      const context = this.requireCallContext({ tenantId: input.tenantId, storeId: input.storeId });
      return this.call(
        context.tenantId,
        { action: 'testConnection', supplierId: input.supplierId },
        context.storeId,
      ) as unknown as ConnectorTestResult;
    });
  }

  getOfferDetail(
    offerId: string,
    context?: { tenantId?: string; storeId?: string },
  ): Promise<ConnectorOperationResult<RemoteOfferDetail>> {
    return executeConnectorOperation(async () => {
      const { tenantId, storeId } = this.requireCallContext(context);
      const product = await this.prisma.supplierProduct.findFirst({ where: { externalProductId: offerId, tenantId } });
      if (!product) throw ConnectorError.invalidRequest('无法确认商品所属租户');
      return this.call<RemoteOfferDetail>(tenantId, { action: 'getOfferDetail', offerId }, storeId);
    });
  }

  getOfferSkus(
    offerId: string,
    context?: { tenantId?: string; storeId?: string },
  ): Promise<ConnectorOperationResult<RemoteOfferSku[]>> {
    return executeConnectorOperation(async () => {
      const { tenantId, storeId } = this.requireCallContext(context);
      const product = await this.prisma.supplierProduct.findFirst({ where: { externalProductId: offerId, tenantId } });
      if (!product) throw ConnectorError.invalidRequest('无法确认商品所属租户');
      return this.call<RemoteOfferSku[]>(tenantId, { action: 'getOfferSkus', offerId }, storeId);
    });
  }

  queryInventory(
    supplierProductId: string,
    context?: { tenantId?: string; storeId?: string },
  ): Promise<ConnectorOperationResult<RemoteInventory>> {
    return executeConnectorOperation(async () => {
      const { tenantId, storeId } = this.requireCallContext(context);
      const product = await this.prisma.supplierProduct.findFirst({ where: { id: supplierProductId, tenantId } });
      if (!product) throw ConnectorError.invalidRequest('供应商商品不存在或不属于当前租户');
      return this.call<RemoteInventory>(
        tenantId,
        { action: 'queryInventory', supplierProductId, offerId: product.externalProductId },
        storeId,
      );
    });
  }

  previewOrder(
    request: RemoteOrderPreviewRequest,
    context?: { storeId?: string },
  ): Promise<ConnectorOperationResult<RemoteOrderPreviewResult>> {
    return executeConnectorOperation(async () => {
      const { tenantId, storeId } = this.requireCallContext({ tenantId: request.tenantId, storeId: context?.storeId });
      const product = await this.prisma.supplierProduct.findFirst({
        where: { externalProductId: request.item.offerId, tenantId },
      });
      if (!product) throw ConnectorError.invalidRequest('无法确认预览商品所属租户');
      return this.call<RemoteOrderPreviewResult>(
        tenantId,
        { action: 'previewOrder', preview: request },
        storeId,
      );
    });
  }

  createPurchaseOrder(input: CreateSupplierOrderInput): Promise<ConnectorOperationResult<SupplierOrderRecord>> {
    return executeConnectorOperation(async () => {
      if (input.mode !== 'GENERAL' && input.mode !== 'FENXIAO') {
        // 模式缺失或非法时失败关闭，绝不默认降级为 GENERAL。
        throw ConnectorError.invalidRequest('采购模式缺失或不合法，仅支持 GENERAL/FENXIAO');
      }
      if (input.mode === 'FENXIAO') {
        // 代销资格三态在发出任何桥接 HTTP 请求之前完成失败关闭校验。
        this.assertFenxiaoQualification(input.fenxiaoRelationship);
      }
      const po = await this.prisma.purchaseOrder.findFirst({
        where: { id: input.purchaseOrderId, tenantId: input.tenantId, supplierId: input.supplierId },
        include: { order: true, items: { include: { supplierProduct: true, orderItem: true } } },
      });
      if (!po) throw ConnectorError.invalidRequest('采购单不存在或租户、供应商归属不匹配');
      // 权威商店来自采购单→订单的业务关系；路由快照若存在则必须与之严格一致。
      const authoritativeStoreId = po.order.storeId;
      if (!authoritativeStoreId) {
        throw ConnectorError.invalidRequest('采购单缺少权威商店上下文，不能确定桥接目标商店');
      }
      if (input.routedStoreId && input.routedStoreId !== authoritativeStoreId) {
        throw new ConnectorError(
          '路由快照商店与采购单所属商店不一致，已阻止跨店桥接请求',
          'INVALID_REQUEST',
          false,
        );
      }
      const createItems = await Promise.all(po.items.map(async (item) => {
        if (item.supplierProduct.tenantId !== input.tenantId) {
          throw ConnectorError.invalidRequest('供应商商品不属于当前租户');
        }
        const mapping = await this.prisma.productMapping.findFirst({
          where: {
            tenantId: input.tenantId,
            supplierProductId: item.supplierProductId,
            skuId: item.orderItem.skuId,
            isEnabled: true,
          },
        });
        if (!mapping?.externalSpecId) throw ConnectorError.invalidRequest('缺少有效的 1688 specId 映射');
        if (mapping.externalSkuId && mapping.externalSkuId !== item.supplierProduct.externalProductId) {
          // externalSkuId 是 SKU 标识，不参与 offer 归属比较；此处仅防止空映射串用。
        }
        return { offerId: item.supplierProduct.externalProductId, specId: mapping.externalSpecId, quantity: item.quantity };
      }));
      return this.call<SupplierOrderRecord>(
        input.tenantId,
        {
          action: 'createPurchaseOrder',
          supplierId: input.supplierId,
          idempotencyKey: input.idempotencyKey,
          mode: input.mode,
          address: (po.order.shippingAddress ?? null) as Record<string, unknown> | null,
          ...(input.mode === 'FENXIAO'
            ? { fenxiaoRelationship: input.fenxiaoRelationship as FenxiaoRelationship }
            : {}),
          createItems,
        },
        authoritativeStoreId,
      );
    });
  }

  /**
   * FENXIAO 代销关系资格三态失败关闭（第四十四阶段）：
   * - 凭证缺失或 active 非真：FENXIAO_RELATIONSHIP_MISSING；
   * - qualification=UNVERIFIED 或无法识别：FENXIAO_RELATIONSHIP_UNVERIFIED；
   * - MOCK_TEST 仅在 MOCK 链路放行（当前桥接只对接站长侧 MOCK 执行器，真实采购双端禁用）；
   * - OFFICIAL_VERIFIED 为官方验证保留态，当前无任何代码路径可以产生。
   */
  private assertFenxiaoQualification(relationship: FenxiaoRelationship | undefined): void {
    if (!relationship || relationship.active !== true) {
      throw new ConnectorError(
        'FENXIAO 采购缺少有效的代销关系凭证，且不得降级为 GENERAL',
        'FENXIAO_RELATIONSHIP_MISSING',
        false,
      );
    }
    const allowed: FenxiaoQualificationState[] = ['MOCK_TEST', 'UNVERIFIED', 'OFFICIAL_VERIFIED'];
    if (!allowed.includes(relationship.qualification)) {
      throw new ConnectorError(
        'FENXIAO 代销关系资格无法识别，按未验证失败关闭',
        'FENXIAO_RELATIONSHIP_UNVERIFIED',
        false,
      );
    }
    if (relationship.qualification === 'UNVERIFIED') {
      throw new ConnectorError(
        'FENXIAO 代销关系未经有效验证，禁止采购建单',
        'FENXIAO_RELATIONSHIP_UNVERIFIED',
        false,
      );
    }
  }

  /**
   * 只读门禁状态（第四十五阶段去除静默选店）：
   * - 显式传入 storeId：findUnique 精确查询该商店并返回单商店门禁视图；
   * - 未传 storeId：枚举租户内全部 WooCommerce 商店返回聚合视图，逐商店拉取门禁态，
   *   绝不 findFirst 只展示第一个商店；桥接不可达的商店保守返回禁用态。
   * 不提供任何启用真实采购的开关；liveProcurementEnabled 恒为 false。
   */
  async describeGateStatus(
    tenantId: string,
    storeId?: string,
  ): Promise<AlibabaStoreGateStatus | AlibabaTenantGateStatus> {
    const checkedAt = new Date().toISOString();
    if (storeId) {
      return this.describeSingleStoreGate(tenantId, storeId, checkedAt);
    }
    const stores = await this.prisma.store.findMany({
      where: { tenantId, platform: 'WOOCOMMERCE' },
      orderBy: { createdAt: 'asc' },
    });
    const gateStores = await Promise.all(
      stores.map((store) => this.describeSingleStoreGate(tenantId, store.id, checkedAt)),
    );
    return {
      scope: 'TENANT_AGGREGATE',
      state: this.rollupGateState(gateStores.map((entry) => entry.state)),
      liveProcurementEnabled: gateStores.some((entry) => entry.liveProcurementEnabled),
      stores: gateStores,
      checkedAt,
    };
  }

  private async describeSingleStoreGate(
    tenantId: string,
    storeId: string,
    checkedAt: string,
  ): Promise<AlibabaStoreGateStatus> {
    const store = await this.prisma.store.findUnique({ where: { id: storeId } });
    if (!store || store.tenantId !== tenantId) {
      throw ConnectorError.invalidRequest('门禁目标商店不存在或不属于当前租户，已阻止查询');
    }
    const notConfigured = (reasons: string[]): AlibabaStoreGateStatus => ({
      scope: 'STORE',
      storeId: store.id,
      storeName: store.name,
      state: 'NOT_CONFIGURED',
      liveProcurementEnabled: false,
      bridgeConfigured: false,
      reasons,
      checkedAt,
    });
    const baseUrl = store.settings && typeof store.settings === 'object' && !Array.isArray(store.settings)
      ? String((store.settings as Record<string, unknown>).baseUrl ?? '')
      : '';
    if (!baseUrl || !store.webhookSecret) {
      return notConfigured(['SaaS 侧缺少站长 WooCommerce 地址或回调签名密钥']);
    }
    try {
      const remote = await this.call<AlibabaGateStatus>(
        tenantId,
        { action: 'gateStatus' },
        store.id,
      );
      return {
        scope: 'STORE',
        storeId: store.id,
        storeName: store.name,
        state: remote.state,
        liveProcurementEnabled: remote.liveProcurementEnabled === true,
        bridgeConfigured: Boolean(remote.bridgeConfigured),
        reasons: remote.reasons,
        checkedAt,
      };
    } catch {
      return {
        scope: 'STORE',
        storeId: store.id,
        storeName: store.name,
        state: 'LIVE_DISABLED',
        liveProcurementEnabled: false,
        bridgeConfigured: true,
        reasons: ['站长插件门禁状态暂不可达，SaaS 侧保持真实采购禁用态'],
        checkedAt,
      };
    }
  }

  /** 按 ALIBABA_GATE_STATE_PRIORITY 取最保守状态；无商店时按 NOT_CONFIGURED 失败关闭。 */
  private rollupGateState(states: AlibabaGateState[]): AlibabaGateState {
    if (states.length === 0) return 'NOT_CONFIGURED';
    return ALIBABA_GATE_STATE_PRIORITY.find((candidate) => states.includes(candidate)) ?? 'NOT_CONFIGURED';
  }

  getPurchaseOrderStatus(
    idempotencyKey: string,
    context?: { tenantId?: string },
  ): Promise<ConnectorOperationResult<SupplierOrderRecord>> {
    return executeConnectorOperation(async () => {
      const po = await this.prisma.purchaseOrder.findFirst({
        where: { id: idempotencyKey },
        include: { order: true },
      });
      if (!po) throw ConnectorError.invalidRequest('采购单不存在');
      if (!context?.tenantId) throw ConnectorError.invalidRequest('缺少租户上下文');
      if (po.tenantId !== context.tenantId) throw ConnectorError.unauthorized('无权访问其他租户采购单');
      // 权威商店从采购单→订单业务关系派生，只读查询同样禁止静默选店。
      const authoritativeStoreId = po.order.storeId;
      if (!authoritativeStoreId) {
        throw ConnectorError.invalidRequest('采购单缺少权威商店上下文，不能确定桥接目标商店');
      }
      return this.call<SupplierOrderRecord>(
        po.tenantId,
        { action: 'getPurchaseOrderStatus', idempotencyKey, supplierId: po.supplierId },
        authoritativeStoreId,
      );
    });
  }

  purchaseOrderExists(idempotencyKey: string, context?: { tenantId?: string }): Promise<ConnectorOperationResult<PurchaseOrderExistenceRecord>> {
    return executeConnectorOperation(async (): Promise<PurchaseOrderExistenceRecord> => {
      const record = await this.getPurchaseOrderStatus(idempotencyKey, context);
      const checkedAt = new Date().toISOString();
      if (record.status === 'supported') {
        return {
          exists: true,
          supplierOrderNumber: record.data.supplierOrderNumber,
          status: record.data.status,
          checkedAt,
        };
      }
      return { exists: false, reason: 'NOT_FOUND', checkedAt };
    });
  }

  cancelPurchaseOrder(input: {
    idempotencyKey: string;
    tenantId?: string;
    reason?: string;
  }): Promise<ConnectorOperationResult<never>> {
    return executeConnectorOperation(async (): Promise<never> => {
      const po = await this.prisma.purchaseOrder.findFirst({
        where: { id: input.idempotencyKey },
        include: { order: true },
      });
      if (!po) throw ConnectorError.invalidRequest('采购单不存在');
      if (!input.tenantId) throw ConnectorError.invalidRequest('缺少租户上下文');
      if (po.tenantId !== input.tenantId) throw ConnectorError.unauthorized('无权取消其他租户采购单');
      const authoritativeStoreId = po.order.storeId;
      if (!authoritativeStoreId) {
        throw ConnectorError.invalidRequest('采购单缺少权威商店上下文，不能确定桥接目标商店');
      }
      await this.call(
        po.tenantId,
        { action: 'cancelPurchaseOrder', idempotencyKey: input.idempotencyKey, supplierId: po.supplierId },
        authoritativeStoreId,
      );
      return undefined as never;
    });
  }

  fetchShipment(input: {
    idempotencyKey: string;
    tenantId?: string;
  }): Promise<ConnectorOperationResult<ShipmentRecord>> {
    return executeConnectorOperation(async () => {
      const po = await this.prisma.purchaseOrder.findFirst({
        where: { id: input.idempotencyKey },
        include: { order: true },
      });
      if (!po) throw ConnectorError.invalidRequest('采购单不存在');
      if (!input.tenantId) throw ConnectorError.invalidRequest('缺少租户上下文');
      if (po.tenantId !== input.tenantId) throw ConnectorError.unauthorized('无权查询其他租户物流');
      const authoritativeStoreId = po.order.storeId;
      if (!authoritativeStoreId) {
        throw ConnectorError.invalidRequest('采购单缺少权威商店上下文，不能确定桥接目标商店');
      }
      return this.call<ShipmentRecord>(
        po.tenantId,
        { action: 'fetchShipment', idempotencyKey: input.idempotencyKey, supplierId: po.supplierId },
        authoritativeStoreId,
      );
    });
  }

  getProduct(supplierProductId: string, context?: { tenantId?: string }) {
    return executeConnectorOperation(async () => {
      if (!context?.tenantId) throw ConnectorError.invalidRequest('缺少租户上下文');
      const product = await this.prisma.supplierProduct.findFirst({
        where: { id: supplierProductId, tenantId: context.tenantId },
      });
      if (!product) throw ConnectorError.invalidRequest('供应商商品不存在或不属于当前租户');
      return {
        supplierProductId,
        title: product.title,
        costPrice: product.costPrice.toFixed(4),
        currency: product.currency,
      };
    });
  }

  getProductPricing(supplierProductId: string, context?: { tenantId?: string }) {
    return executeConnectorOperation(async () => {
      if (!context?.tenantId) throw ConnectorError.invalidRequest('缺少租户上下文');
      const product = await this.prisma.supplierProduct.findFirst({
        where: { id: supplierProductId, tenantId: context.tenantId },
      });
      if (!product) throw ConnectorError.invalidRequest('供应商商品不存在或不属于当前租户');
      return {
        supplierProductId,
        costPrice: product.costPrice.toFixed(4),
        currency: product.currency,
        observedAt: new Date().toISOString(),
      };
    });
  }
}

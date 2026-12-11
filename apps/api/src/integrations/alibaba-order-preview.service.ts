// SupplyBridge (c) 2026 www.djkz.top | 开发者: 微信 XTZDDJ / QQ 248197309 / admin@djkz.top
import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import { AlibabaPurchaseMode, AlibabaOrderPreviewStatus, Prisma } from '@prisma/client';
import { createHash } from 'node:crypto';
import type {
  RemoteOrderPreviewRequest,
  RemoteOrderPreviewResult,
} from '../connectors/connector-sdk';
import { PrismaService } from '../prisma/prisma.service';
import type { AccessTokenPayload } from '../auth/auth.types';
import type { AlibabaCatalogClient, AlibabaOfferDetail, AlibabaOfferSku } from './alibaba-catalog.types';
import { knownValue } from './alibaba-catalog.types';
import { MockAlibaba1688CatalogClient } from './mock-alibaba-catalog.client';
import { MockAlibaba1688OrderPreviewClient } from './mock-alibaba-order-preview.client';
import type { AlibabaOrderPreviewClient } from './alibaba-order-preview.types';
import { AlibabaPurchaseModeDto, CreateAlibabaOrderPreviewDto } from './order-preview-dto';
import { AlibabaAccountRouter, type AlibabaAccountRoute } from './alibaba-account-router.service';
import { AlibabaOfficialClient } from './alibaba-official.client';

interface SupplierAlibabaSettings {
  accountId?: unknown;
  allowedModes?: unknown;
  fulfillmentPolicy?: unknown;
  liveProcurementEnabled?: unknown;
}

const PREVIEW_TTL_MS = 5 * 60_000;

@Injectable()
export class AlibabaOrderPreviewService {
  constructor(
    private readonly prisma: PrismaService,

    private readonly mockCatalog: MockAlibaba1688CatalogClient,
    private readonly mockPreview: MockAlibaba1688OrderPreviewClient,
    private readonly accountRouter: AlibabaAccountRouter,
    @Optional() private readonly catalogClient?: AlibabaCatalogClient,
    @Optional() private readonly previewClient?: AlibabaOrderPreviewClient,
    @Optional() private readonly officialClient?: AlibabaOfficialClient,
  ) {}

  private catalog(): AlibabaCatalogClient {
    return this.catalogClient ?? this.mockCatalog;
  }

  private previewer(): AlibabaOrderPreviewClient {
    return this.previewClient ?? this.mockPreview;
  }

  private stableStringify(value: unknown): string {
    if (Array.isArray(value)) return `[${value.map((item) => this.stableStringify(item)).join(',')}]`;
    if (value && typeof value === 'object') {
      return `{${Object.entries(value as Record<string, unknown>)
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([key, item]) => `${JSON.stringify(key)}:${this.stableStringify(item)}`)
        .join(',')}}`;
    }
    return JSON.stringify(value ?? null);
  }

  private contextHash(payload: unknown): string {
    return createHash('sha256').update(this.stableStringify(payload)).digest('hex');
  }

  private async assertContext(user: AccessTokenPayload, dto: CreateAlibabaOrderPreviewDto) {
    const mapping = await this.prisma.productMapping.findFirst({
      where: { id: dto.productMappingId, tenantId: user.tenantId },
      include: {
        sku: { include: { product: true } },
        supplierProduct: { include: { supplier: true } },
      },
    });
    if (!mapping) throw new BadRequestException('商品映射不存在或不属于当前租户');
    if (mapping.supplierProduct.supplierId !== dto.supplierId) {
      throw new BadRequestException('供应商与供货商品映射不匹配');
    }
    if (!mapping.isEnabled) throw new BadRequestException('商品映射已停用，不能预览采购');
    if (!mapping.externalSpecId) throw new BadRequestException('映射缺少 1688 specId，不能预览采购');
    if (!mapping.supplierProduct.isActive) throw new BadRequestException('供货商品已停用');
    if (mapping.sku.status !== 'ACTIVE' || mapping.sku.product.status !== 'ACTIVE') {
      throw new BadRequestException('商城 SKU 或商品已停用');
    }
    if (mapping.supplierProduct.supplier.status !== 'ACTIVE') {
      throw new BadRequestException('供应商未处于可用状态');
    }

    if (dto.purchaseOrderId) {
      const po = await this.prisma.purchaseOrder.findFirst({
        where: { id: dto.purchaseOrderId, tenantId: user.tenantId, supplierId: dto.supplierId },
        include: { items: { include: { orderItem: { select: { skuId: true } } } } },
      });
      if (!po) throw new BadRequestException('采购单不存在、不属于当前租户或供应商不匹配');
      const matchesPo = po.items.some(
        (item) => item.supplierProductId === mapping.supplierProductId && item.orderItem.skuId === mapping.skuId,
      );
      if (!matchesPo) throw new BadRequestException('预览商品不属于指定采购单');
    }

    // 第四十四阶段：账号只经确定性路由解析——商店身份取商品所属商店（权威关系），
    // 账号取供应商显式绑定，不再 findFirst 静默选择。
    const route = await this.accountRouter.resolveForPreview({
      tenantId: user.tenantId,
      storeId: mapping.sku.product.storeId,
      supplier: mapping.supplierProduct.supplier,
    });

    const settings = (mapping.supplierProduct.supplier.settings ?? {}) as { alibaba1688?: SupplierAlibabaSettings };
    const alibabaSettings = settings.alibaba1688;
    if (!alibabaSettings) {
      throw new ForbiddenException('供应商未配置 1688 采购授权，不能预览采购');
    }
    // 第四十八阶段：route.account 已由 AlibabaAccountRouter 证明是该供应商在当前商店的
    // 显式授权账号（商店级绑定优先，或供应商默认账号），并通过租户、状态、商店作用域与
    // 候选歧义校验；因此不再要求与 settings.alibaba1688.accountId 相等——该等式会错误阻断
    // 第四十五阶段“同供应商、不同商店使用不同商店级专用账号”的合法配置。
    const allowedModes = Array.isArray(alibabaSettings.allowedModes) ? alibabaSettings.allowedModes : [];
    if (!allowedModes.includes(dto.mode)) {
      throw new ForbiddenException(`供应商未允许 ${dto.mode} 采购模式`);
    }

    return { mapping, route, alibabaSettings };
  }

  private buildRemoteRequest(
    user: AccessTokenPayload,
    dto: CreateAlibabaOrderPreviewDto,
    offer: AlibabaOfferDetail,
    spec: AlibabaOfferSku,
  ): RemoteOrderPreviewRequest {
    return {
      tenantId: user.tenantId,
      mode: dto.mode === AlibabaPurchaseModeDto.FENXIAO ? 'FENXIAO' : 'GENERAL',
      item: {
        offerId: offer.offerId,
        specId: spec.specId,
        skuId: spec.skuId,
        quantity: dto.quantity,
      },
      address: dto.address,
      // 第四十八阶段：商家售价是经营敏感数据，仅保留在 SaaS 本地 requestSnapshot 中
      // 供利润与变价校验使用；远程预览请求（MOCK/插件桥接）不携带该字段，供应商侧无需也无法获知售价。
    };
  }

  private assertInventory(offer: AlibabaOfferDetail, spec: AlibabaOfferSku, quantity: number) {
    const stale = Date.now() - new Date(offer.observedAt).getTime() > PREVIEW_TTL_MS;
    const field = spec.quantityAvailable.state === 'KNOWN' ? spec.quantityAvailable : offer.quantityAvailable;
    if (stale) return { code: 'INVENTORY_STALE', message: '库存数据已过期，不能按当前预览自动采购' };
    if (field.state !== 'KNOWN') return { code: 'INVENTORY_UNKNOWN', message: '库存未知，不能自动放行采购' };
    if (field.value < quantity) return { code: 'INSUFFICIENT_STOCK', message: `库存不足，当前可售 ${field.value}` };
    return null;
  }

  private assertMerchantRules(input: {
    unitPrice: string;
    saleUnitPrice: string;
    maxPurchasePrice: Prisma.Decimal | null;
    minMarginRate: Prisma.Decimal | null;
  }) {
    const unit = new Prisma.Decimal(input.unitPrice);
    const sale = new Prisma.Decimal(input.saleUnitPrice);
    if (unit.isNaN() || unit.lte(0)) return { code: 'INVALID_PRICE', message: '采购价格必须是明确的正数' };
    if (sale.isNaN() || sale.lte(0)) return { code: 'INVALID_SALE_PRICE', message: '销售价格必须是明确的正数' };
    if (input.maxPurchasePrice && unit.greaterThan(input.maxPurchasePrice)) {
      return { code: 'PURCHASE_PRICE_LIMIT_EXCEEDED', message: '采购价格超过商家设置的最高采购价' };
    }
    if (input.minMarginRate) {
      const margin = sale.minus(unit).div(sale);
      if (margin.lessThan(input.minMarginRate)) {
        return { code: 'MARGIN_TOO_LOW', message: '预计毛利率低于商家要求' };
      }
    }
    return null;
  }

  private async saveRecord(input: {
    user: AccessTokenPayload;
    dto: CreateAlibabaOrderPreviewDto;
    source: string;
    status: AlibabaOrderPreviewStatus;
    route: AlibabaAccountRoute;
    result?: RemoteOrderPreviewResult;
    errorCode?: string;
    errorMessage?: string;
  }) {
    const requestSnapshot = {
      supplierId: input.dto.supplierId,
      productMappingId: input.dto.productMappingId,
      purchaseOrderId: input.dto.purchaseOrderId ?? null,
      mode: input.dto.mode,
      quantity: input.dto.quantity,
      saleUnitPrice: input.dto.saleUnitPrice,
      address: input.dto.address,
    };
    const success = input.status === AlibabaOrderPreviewStatus.SUCCESS ? input.result : null;
    const result = input.result;
    return this.prisma.alibabaOrderPreview.create({
      data: {
        tenantId: input.user.tenantId,
        supplierId: input.dto.supplierId,
        purchaseOrderId: input.dto.purchaseOrderId,
        productMappingId: input.dto.productMappingId,
        mode: input.dto.mode === AlibabaPurchaseModeDto.FENXIAO ? AlibabaPurchaseMode.FENXIAO : AlibabaPurchaseMode.GENERAL,
        status: input.status,
        source: input.source,
        currency: result?.currency ?? 'CNY',
        quantity: input.dto.quantity,
        unitPrice: success?.unitPrice ? new Prisma.Decimal(success.unitPrice) : undefined,
        itemsAmount: success?.itemsAmount ? new Prisma.Decimal(success.itemsAmount) : undefined,
        freightAmount: success?.freightAmount ? new Prisma.Decimal(success.freightAmount) : undefined,
        discountAmount: success?.discountAmount ? new Prisma.Decimal(success.discountAmount) : undefined,
        totalAmount: success?.totalAmount ? new Prisma.Decimal(success.totalAmount) : undefined,
        requestSnapshot: requestSnapshot as unknown as Prisma.InputJsonValue,
        resultSnapshot: result ? (result as unknown as Prisma.InputJsonValue) : undefined,
        contextHash: this.contextHash(requestSnapshot),
        integrationAccountId: input.route.account.id,
        routedStoreId: input.route.storeId,
        errorCode: input.errorCode,
        errorMessage: input.errorMessage,
        previewedAt: result ? new Date(result.previewedAt) : new Date(),
        expiresAt: result ? new Date(result.expiresAt) : new Date(Date.now() + PREVIEW_TTL_MS),
      },
    });
  }

  async preview(user: AccessTokenPayload, dto: CreateAlibabaOrderPreviewDto) {
    const { mapping, route, alibabaSettings } = await this.assertContext(user, dto);
    const offerId = mapping.supplierProduct.externalProductId;
    // 第五十一阶段：真实采购开关开启且账号已解析时，用官方客户端走真实 1688 接口；
    // 否则保持 MOCK 链路（默认关闭，绝不静默切换到真实建单）。
    const live = alibabaSettings.liveProcurementEnabled === true && this.officialClient;
    const offer = live
      ? (await this.officialClient!.getOffer(route.account, offerId)) as unknown as AlibabaOfferDetail
      : await this.catalog().getOffer({ offerId });
    const spec = offer.skus.find((item) => item.specId === mapping.externalSpecId);
    if (!spec) {
      return this.saveRecord({
        user,
        dto,
        route,
        source: offer.source,
        status: AlibabaOrderPreviewStatus.FAILED,
        errorCode: 'SPEC_NOT_FOUND',
        errorMessage: '1688 规格不存在或已失效',
      });
    }

    const inventoryError = this.assertInventory(offer, spec, dto.quantity);
    if (inventoryError) {
      return this.saveRecord({
        user,
        dto,
        route,
        source: offer.source,
        status: AlibabaOrderPreviewStatus.FAILED,
        errorCode: inventoryError.code,
        errorMessage: inventoryError.message,
      });
    }

    const remoteRequest = this.buildRemoteRequest(user, dto, offer, spec);
    const result = live
      ? await this.officialClient!.previewOrder(route.account, remoteRequest)
      : await this.previewer().previewOrder(remoteRequest);
    if (!result.success || !result.unitPrice || !result.totalAmount) {
      return this.saveRecord({
        user,
        dto,
        route,
        source: result.source,
        status: AlibabaOrderPreviewStatus.FAILED,
        result,
        errorCode: result.errorCode ?? 'PROVIDER_REJECTED',
        errorMessage: result.errorMessage ?? '供应商未返回可确认的预览结果',
      });
    }

    if (alibabaSettings.fulfillmentPolicy && alibabaSettings.fulfillmentPolicy !== result.fulfillmentPolicy) {
      return this.saveRecord({
        user,
        dto,
        route,
        source: result.source,
        status: AlibabaOrderPreviewStatus.FAILED,
        result,
        errorCode: 'FULFILLMENT_POLICY_MISMATCH',
        errorMessage: '供应商履约策略与商家配置不一致',
      });
    }

    const priceError = this.assertMerchantRules({
      unitPrice: result.unitPrice,
      saleUnitPrice: dto.saleUnitPrice,
      maxPurchasePrice: mapping.maxPurchasePrice,
      minMarginRate: mapping.minMarginRate,
    });
    if (priceError) {
      return this.saveRecord({
        user,
        dto,
        route,
        source: result.source,
        status: AlibabaOrderPreviewStatus.FAILED,
        result,
        errorCode: priceError.code,
        errorMessage: priceError.message,
      });
    }

    return this.saveRecord({ user, dto, route, source: result.source, status: AlibabaOrderPreviewStatus.SUCCESS, result });
  }

  private async getOwned(user: AccessTokenPayload, id: string) {
    const record = await this.prisma.alibabaOrderPreview.findFirst({ where: { id, tenantId: user.tenantId } });
    if (!record) throw new NotFoundException('预览记录不存在或无权访问');
    return record;
  }

  private async markExpiredIfNeeded(record: PrismaPromiseRecord) {
    if (record.status === AlibabaOrderPreviewStatus.SUCCESS && record.expiresAt.getTime() <= Date.now()) {
      return this.prisma.alibabaOrderPreview.update({
        where: { id: record.id },
        data: { status: AlibabaOrderPreviewStatus.EXPIRED },
      });
    }
    return record;
  }

  async get(user: AccessTokenPayload, id: string) {
    return this.markExpiredIfNeeded(await this.getOwned(user, id));
  }

  async validate(user: AccessTokenPayload, id: string, dto: CreateAlibabaOrderPreviewDto) {
    const existing = await this.getOwned(user, id);
    const expectedHash = this.contextHash({
      supplierId: dto.supplierId,
      productMappingId: dto.productMappingId,
      purchaseOrderId: dto.purchaseOrderId ?? null,
      mode: dto.mode,
      quantity: dto.quantity,
      saleUnitPrice: dto.saleUnitPrice,
      address: dto.address,
    });
    if (existing.contextHash !== expectedHash) {
      return { status: 'CONTEXT_CHANGED' as const, preview: existing, reason: '商品、数量、地址、价格或采购模式已变化，需要重新预览' };
    }
    const current = await this.markExpiredIfNeeded(existing);
    if (current.status !== AlibabaOrderPreviewStatus.SUCCESS) {
      return { status: current.status === AlibabaOrderPreviewStatus.EXPIRED ? 'EXPIRED' : 'FAILED', preview: current };
    }

    const fresh = await this.preview(user, dto);
    if (fresh.status !== AlibabaOrderPreviewStatus.SUCCESS) {
      return { status: 'PREVIEW_NO_LONGER_VALID' as const, preview: existing, latest: fresh };
    }
    if (fresh.totalAmount?.toFixed(4) !== existing.totalAmount?.toFixed(4) || fresh.unitPrice?.toFixed(4) !== existing.unitPrice?.toFixed(4)) {
      return { status: 'PRICE_CHANGED' as const, preview: existing, latest: fresh };
    }
    return { status: 'VALID' as const, preview: existing, latest: fresh };
  }
}

type PrismaPromiseRecord = NonNullable<Awaited<ReturnType<PrismaService['alibabaOrderPreview']['findFirst']>>>;

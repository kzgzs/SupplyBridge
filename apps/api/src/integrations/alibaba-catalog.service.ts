// SupplyBridge (c) 2026 www.djkz.top | 开发者: 微信 XTZDDJ / QQ 248197309 / admin@djkz.top
import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { MockAlibaba1688CatalogClient } from './mock-alibaba-catalog.client';
import {
  knownValue,
  type AlibabaCatalogClient,
  type AlibabaField,
  type AlibabaOfferDetail,
  type AlibabaOfferSku,
} from './alibaba-catalog.types';
import type {
  ImportAlibabaOfferDto,
  UpdateAlibabaSpecMappingDto,
  UpsertAlibabaSpecMappingDto,
} from './catalog-dto';
import type { AccessTokenPayload } from '../auth/auth.types';

const FRESH_OFFER_MS = 5 * 60 * 1000;

type CatalogCheckStatus =
  | 'VALID'
  | 'MISSING_SPEC_ID'
  | 'SPEC_NOT_FOUND'
  | 'SPEC_CHANGED'
  | 'STALE'
  | 'UNVERIFIED';

@Injectable()
export class AlibabaCatalogService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly mockClient: MockAlibaba1688CatalogClient,
    @Optional() private readonly injectedClient?: AlibabaCatalogClient,
  ) {}

  private client(): AlibabaCatalogClient {
    return this.injectedClient ?? this.mockClient;
  }

  async getOffer(user: AccessTokenPayload, offerId: string) {
    const offer = await this.safeGetOffer(offerId);
    return this.decorateOffer(offer, user.tenantId);
  }

  private async safeGetOffer(offerId: string): Promise<AlibabaOfferDetail> {
    try {
      return await this.client().getOffer({ offerId });
    } catch (error) {
      throw new NotFoundException(error instanceof Error ? error.message : '1688 商品不存在或当前无法查询');
    }
  }

  private isStale(offer: AlibabaOfferDetail): boolean {
    return Date.now() - new Date(offer.observedAt).getTime() > FRESH_OFFER_MS;
  }

  private inventoryState(field: AlibabaField<number>, stale: boolean) {
    if (field.state !== 'KNOWN') return { trustStatus: 'UNKNOWN' as const, quantity: null, stale };
    return {
      trustStatus: stale ? ('STALE' as const) : ('TRUSTED' as const),
      quantity: field.value,
      stale,
    };
  }

  private decorateOffer(offer: AlibabaOfferDetail, tenantId?: string) {
    const stale = this.isStale(offer);
    return {
      offer,
      tenantId,
      source: offer.source,
      observedAt: offer.observedAt,
      freshness: stale ? 'STALE' : 'FRESH',
      price: {
        wholesale: offer.wholesalePrice,
        consign: offer.consignPrice,
      },
      inventory: this.inventoryState(offer.quantityAvailable, stale),
      // 查询或映射成功只代表目录数据可用，不代表允许自动采购；采购仍由后续采购模块单独校验。
      autoPurchaseEligible: false,
    };
  }

  private async assertSupplier(tenantId: string, supplierId: string) {
    const supplier = await this.prisma.supplier.findFirst({ where: { id: supplierId, tenantId } });
    if (!supplier) throw new BadRequestException('供应商不存在或不属于当前租户');
    return supplier;
  }

  private selectCostPrice(offer: AlibabaOfferDetail): AlibabaField<string> {
    const consign = knownValue(offer.consignPrice);
    if (consign !== null) return { state: 'KNOWN', value: consign };
    const wholesale = knownValue(offer.wholesalePrice);
    if (wholesale !== null) return { state: 'KNOWN', value: wholesale };
    return offer.consignPrice.state === 'NOT_PROVIDED' ? offer.wholesalePrice : offer.consignPrice;
  }

  async importOffer(user: AccessTokenPayload, dto: ImportAlibabaOfferDto) {
    await this.assertSupplier(user.tenantId, dto.supplierId);
    const offer = await this.safeGetOffer(dto.offerId);
    const costPrice = this.selectCostPrice(offer);
    if (costPrice.state !== 'KNOWN') {
      throw new BadRequestException('商品缺少明确的分销价或批发价，暂不能导入供货商品');
    }

    const priceDecimal = new Prisma.Decimal(costPrice.value);
    const stale = this.isStale(offer);
    const existing = await this.prisma.supplierProduct.findFirst({
      where: { supplierId: dto.supplierId, externalProductId: offer.offerId },
    });

    let supplierProduct = existing;
    if (existing) {
      const costChanged = !existing.costPrice.equals(priceDecimal);
      supplierProduct = await this.prisma.supplierProduct.update({
        where: { id: existing.id },
        data: {
          title: offer.title,
          costPrice: priceDecimal,
          minOrderQty: knownValue(offer.minOrderQuantity),
        },
      });
      if (costChanged) {
        await this.prisma.priceHistory.create({
          data: {
            tenantId: user.tenantId,
            supplierProductId: existing.id,
            oldPrice: existing.costPrice,
            newPrice: priceDecimal,
            currency: offer.currency,
            source: offer.source,
          },
        });
      }
    } else {
      supplierProduct = await this.prisma.supplierProduct.create({
        data: {
          tenantId: user.tenantId,
          supplierId: dto.supplierId,
          externalProductId: offer.offerId,
          title: offer.title,
          costPrice: priceDecimal,
          currency: offer.currency,
          minOrderQty: knownValue(offer.minOrderQuantity),
        },
      });
    }

    const inventory = this.inventoryState(offer.quantityAvailable, stale);
    if (inventory.quantity !== null) {
      await this.prisma.inventorySnapshot.create({
        data: {
          tenantId: user.tenantId,
          supplierProductId: supplierProduct.id,
          quantity: inventory.quantity,
          trustStatus: inventory.trustStatus,
          source: offer.source,
          observedAt: new Date(offer.observedAt),
        },
      });
    }

    return {
      supplierProductId: supplierProduct.id,
      created: existing === null,
      importedPriceType: knownValue(offer.consignPrice) !== null ? 'CONSIGN' : 'WHOLESALE',
      ...this.decorateOffer(offer, user.tenantId),
    };
  }

  private async assertMappingContext(tenantId: string, skuId: string, supplierProductId: string) {
    const sku = await this.prisma.productSku.findFirst({
      where: { id: skuId, tenantId },
      include: { product: true },
    });
    const supplierProduct = await this.prisma.supplierProduct.findFirst({
      where: { id: supplierProductId, tenantId },
      include: { supplier: true },
    });
    if (!sku || !supplierProduct) {
      throw new BadRequestException('商城 SKU 或供货商品不属于当前租户');
    }
    return { sku, supplierProduct };
  }

  private async findSpec(offer: AlibabaOfferDetail, specId: string): Promise<AlibabaOfferSku> {
    const spec = offer.skus.find((item) => item.specId === specId);
    if (!spec) throw new BadRequestException(`1688 规格 specId 已失效：${specId}`);
    return spec;
  }

  private sameAttributes(left: Prisma.JsonValue, right: Prisma.JsonValue): boolean {
    const sort = (value: Prisma.JsonValue): Prisma.JsonValue => {
      if (Array.isArray(value)) return value.map(sort);
      if (value && typeof value === 'object') {
        return Object.fromEntries(Object.entries(value).sort(([a], [b]) => a.localeCompare(b)).map(([k, v]) => [k, sort(v as Prisma.JsonValue)]));
      }
      return value;
    };
    return JSON.stringify(sort(left)) === JSON.stringify(sort(right));
  }

  private specInventory(spec: AlibabaOfferSku, stale: boolean) {
    return this.inventoryState(spec.quantityAvailable, stale);
  }

  async createSpecMapping(user: AccessTokenPayload, dto: UpsertAlibabaSpecMappingDto) {
    const { supplierProduct } = await this.assertMappingContext(user.tenantId, dto.skuId, dto.supplierProductId);
    const offer = await this.safeGetOffer(supplierProduct.externalProductId);
    const spec = await this.findSpec(offer, dto.externalSpecId);

    try {
      return await this.prisma.productMapping.create({
        data: {
          tenantId: user.tenantId,
          skuId: dto.skuId,
          supplierProductId: dto.supplierProductId,
          priority: dto.priority ?? 100,
          isBackup: dto.isBackup ?? false,
          isEnabled: dto.isEnabled ?? true,
          safetyStock: dto.safetyStock,
          maxPurchasePrice: dto.maxPurchasePrice !== undefined ? new Prisma.Decimal(dto.maxPurchasePrice) : undefined,
          minMarginRate: dto.minMarginRate !== undefined ? new Prisma.Decimal(dto.minMarginRate) : undefined,
          externalSpecId: dto.externalSpecId,
          externalSkuId: dto.externalSkuId ?? spec.skuId,
          externalSkuAttributes: (dto.externalSkuAttributes ?? spec.attributes) as Prisma.InputJsonValue,
        },
      });
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        throw new ConflictException('该商城 SKU 与供货商品已经存在映射，请修改原映射');
      }
      throw error;
    }
  }

  async updateSpecMapping(user: AccessTokenPayload, id: string, dto: UpdateAlibabaSpecMappingDto) {
    const mapping = await this.prisma.productMapping.findFirst({ where: { id, tenantId: user.tenantId } });
    if (!mapping) throw new NotFoundException('映射不存在');

    let attributes = dto.externalSkuAttributes as Prisma.InputJsonValue | undefined;
    let externalSkuId = dto.externalSkuId;
    if (dto.externalSpecId) {
      const supplierProduct = await this.prisma.supplierProduct.findFirstOrThrow({
        where: { id: mapping.supplierProductId, tenantId: user.tenantId },
      });
      const offer = await this.safeGetOffer(supplierProduct.externalProductId);
      const spec = await this.findSpec(offer, dto.externalSpecId);
      externalSkuId ??= spec.skuId ?? undefined;
      attributes ??= spec.attributes as Prisma.InputJsonValue;
    }

    return this.prisma.productMapping.update({
      where: { id },
      data: {
        externalSpecId: dto.externalSpecId,
        externalSkuId,
        externalSkuAttributes: attributes,
        priority: dto.priority,
        isBackup: dto.isBackup,
        isEnabled: dto.isEnabled,
        safetyStock: dto.safetyStock,
        maxPurchasePrice: dto.maxPurchasePrice !== undefined ? new Prisma.Decimal(dto.maxPurchasePrice) : undefined,
        minMarginRate: dto.minMarginRate !== undefined ? new Prisma.Decimal(dto.minMarginRate) : undefined,
      },
    });
  }

  async deleteSpecMapping(user: AccessTokenPayload, id: string) {
    const result = await this.prisma.productMapping.deleteMany({
      where: { id, tenantId: user.tenantId },
    });
    if (result.count === 0) throw new NotFoundException('映射不存在');
    return { success: true };
  }

  async checkMapping(user: AccessTokenPayload, id: string) {
    const mapping = await this.prisma.productMapping.findFirst({
      where: { id, tenantId: user.tenantId },
      include: { supplierProduct: true },
    });
    if (!mapping) throw new NotFoundException('映射不存在');
    if (!mapping.externalSpecId) {
      return { status: 'MISSING_SPEC_ID' as CatalogCheckStatus, mapping, offer: null };
    }

    try {
      const offer = await this.safeGetOffer(mapping.supplierProduct.externalProductId);
      const stale = this.isStale(offer);
      const spec = offer.skus.find((item) => item.specId === mapping.externalSpecId);
      if (!spec) return { status: 'SPEC_NOT_FOUND' as CatalogCheckStatus, offer, mapping };

      const skuChanged = Boolean(mapping.externalSkuId && spec.skuId && mapping.externalSkuId !== spec.skuId);
      const attributesChanged =
        mapping.externalSkuAttributes === null ||
        !this.sameAttributes(mapping.externalSkuAttributes, spec.attributes as Prisma.JsonValue);
      if (skuChanged || attributesChanged) {
        return { status: 'SPEC_CHANGED' as CatalogCheckStatus, offer, mapping, currentSpec: spec };
      }

      return {
        status: stale ? ('STALE' as CatalogCheckStatus) : ('VALID' as CatalogCheckStatus),
        offer,
        mapping,
        currentSpec: spec,
        inventory: this.specInventory(spec, stale),
        autoPurchaseEligible: false,
      };
    } catch (error) {
      return {
        status: 'UNVERIFIED' as CatalogCheckStatus,
        mapping,
        reason: error instanceof Error ? error.message : '商品规格当前无法核实',
      };
    }
  }
}

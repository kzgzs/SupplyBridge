// SupplyBridge (c) 2026 www.djkz.top | 开发者: 微信 XTZDDJ / QQ 248197309 / admin@djkz.top
import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import {
  UpdateMappingDto,
  UpdateSupplierProductDto,
  UpsertMappingDto,
} from './dto/catalog.dto';

@Injectable()
export class CatalogService {
  constructor(private readonly prisma: PrismaService) {}

  listSupplierProducts(tenantId: string) {
    return this.prisma.supplierProduct.findMany({
      where: { tenantId },
      include: {
        supplier: { select: { id: true, name: true, code: true } },
        inventorySnapshots: { orderBy: { observedAt: 'desc' }, take: 1 },
      },
      orderBy: { createdAt: 'asc' },
    });
  }

  /** 手动更新供货价：价格变动必须留痕。 */
  async updateSupplierProduct(
    tenantId: string,
    id: string,
    dto: UpdateSupplierProductDto,
  ) {
   	const product = await this.prisma.supplierProduct.findFirst({
   		where: { id, tenantId },
   	});
   	if (!product) throw new NotFoundException('供货商品不存在');

    return this.prisma.$transaction(async (tx) => {
      if (typeof dto.costPrice === 'number') {
        const next = new Prisma.Decimal(dto.costPrice);
        if (!next.equals(product.costPrice)) {
          await tx.priceHistory.create({
            data: {
              tenantId,
              supplierProductId: id,
              oldPrice: product.costPrice,
              newPrice: next,
              currency: product.currency,
              source: 'manual',
            },
          });
        }
      }
      return tx.supplierProduct.update({
        where: { id },
        data: {
          costPrice: dto.costPrice,
          isActive: dto.isActive,
          title: dto.title,
        },
      });
    });
  }

  priceHistory(tenantId: string, supplierProductId: string) {
    return this.prisma.priceHistory.findMany({
      where: { tenantId, supplierProductId },
      orderBy: { changedAt: 'desc' },
    });
  }

  listMappings(tenantId: string) {
    return this.prisma.productMapping.findMany({
      where: { tenantId },
      include: {
        sku: { include: { product: { select: { title: true } } } },
        supplierProduct: { include: { supplier: { select: { name: true } } } },
      },
      orderBy: [{ priority: 'asc' }, { createdAt: 'asc' }],
    });
  }

  async createMapping(tenantId: string, dto: UpsertMappingDto) {
    const sku = await this.prisma.productSku.findFirst({ where: { id: dto.skuId, tenantId } });
    const sp = await this.prisma.supplierProduct.findFirst({
      where: { id: dto.supplierProductId, tenantId },
    });
    if (!sku || !sp) throw new BadRequestException('SKU 或供货商品不属于当前租户');
    return this.prisma.productMapping.create({
      data: {
        tenantId,
        skuId: dto.skuId,
        supplierProductId: dto.supplierProductId,
        priority: dto.priority ?? 100,
        isBackup: dto.isBackup ?? false,
        isEnabled: dto.isEnabled ?? true,
        safetyStock: dto.safetyStock,
        maxPurchasePrice: dto.maxPurchasePrice !== undefined ? new Prisma.Decimal(dto.maxPurchasePrice) : undefined,
        minMarginRate: dto.minMarginRate !== undefined ? new Prisma.Decimal(dto.minMarginRate) : undefined,
      },
    });
  }

  async updateMapping(tenantId: string, id: string, dto: UpdateMappingDto) {
    const mapping = await this.prisma.productMapping.findFirst({ where: { id, tenantId } });
    if (!mapping) throw new NotFoundException('映射不存在');
    return this.prisma.productMapping.update({
      where: { id },
      data: {
        priority: dto.priority,
        isBackup: dto.isBackup,
        isEnabled: dto.isEnabled,
        safetyStock: dto.safetyStock,
        maxPurchasePrice: dto.maxPurchasePrice !== undefined ? new Prisma.Decimal(dto.maxPurchasePrice) : undefined,
        minMarginRate: dto.minMarginRate !== undefined ? new Prisma.Decimal(dto.minMarginRate) : undefined,
      },
    });
  }

  async deleteMapping(tenantId: string, id: string) {
    await this.prisma.productMapping.deleteMany({ where: { id, tenantId } });
    return { success: true };
  }
}

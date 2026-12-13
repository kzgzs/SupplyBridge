// SupplyBridge (c) 2026 www.djkz.top | 开发者: 微信 XTZDDJ / QQ 248197309 / admin@djkz.top
import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { TaobaoParser } from './taobao-parser';
import { TaobaoMtopConnector } from './taobao-mtop-connector';
import { TaobaoMtopConfigService } from './taobao-mtop-config.service';
import type { ParsedProduct } from './taobao-parser';

@Injectable()
export class CollectionService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly parser: TaobaoParser,
    private readonly taobaoConfig: TaobaoMtopConfigService,
  ) {}

  /** 解析链接并落库（幂等：同租户同链接复用）。 */
  async collect(tenantId: string, url: string) {
    const normalized = url.trim();
    const existing = await this.prisma.collectedProduct.findUnique({
      where: { tenantId_sourceUrl: { tenantId, sourceUrl: normalized } },
      include: { skus: true },
    });
    if (existing) return this.toDto(existing);

    const parsed = await this.parseBySource(tenantId, normalized);
    return this.persist(tenantId, normalized, parsed);
  }

  /** 接收浏览器插件回传的已解析商品数据并落库（幂等）。 */
  async importProduct(tenantId: string, dto: {
    source: 'TAOBAO' | 'TMALL';
    sourceUrl: string;
    externalId?: string;
    title: string;
    description?: string;
    imageUrls: string[];
    detailImages?: string[];
    skus: Array<{ name: string; imageUrl?: string; sourcePrice: string; stock?: number; attributes?: Array<{ name: string; value: string }> }>;
  }) {
    const normalized = dto.sourceUrl.trim();
    const existing = await this.prisma.collectedProduct.findUnique({
      where: { tenantId_sourceUrl: { tenantId, sourceUrl: normalized } },
      include: { skus: true },
    });
    if (existing) return this.toDto(existing);

    if (!dto.skus?.length) throw new BadRequestException('未采集到 SKU 数据');

    return this.persist(tenantId, normalized, {
      source: dto.source,
      externalId: dto.externalId,
      title: dto.title,
      description: dto.description,
      imageUrls: dto.imageUrls ?? [],
      detailImages: dto.detailImages ?? [],
      skus: dto.skus.map((s) => ({
        name: s.name,
        imageUrl: s.imageUrl,
        sourcePrice: s.sourcePrice,
        stock: s.stock ?? 0,
        attributes: s.attributes ?? [],
      })),
    });
  }

  /** 优先走 mtop 接口采集（带登录态），失败时回退 HTML 抓取。 */
  private async parseBySource(tenantId: string, url: string): Promise<ParsedProduct> {
    const cred = await this.taobaoConfig.resolveCredential(tenantId);
    // 按租户登录态构造连接器，未配置时走游客态
    const mtop = new TaobaoMtopConnector({ token: cred?.token, cookie: cred?.cookie });
    try {
      return await mtop.parse(url);
    } catch (error) {
      const mtopError = error instanceof Error ? error.message : String(error);
      // 带了登录态 Cookie 时，mtop 失败直接暴露真实原因，不再静默回退（否则看不到签名/风控错误）
      if (cred?.cookie) {
        throw new BadRequestException(`mtop 采集失败：${mtopError}`);
      }
      // 无登录态时回退旧 HTML 抓取
      try {
        return this.parser.parse(url);
      } catch (htmlErr) {
        const htmlMsg = htmlErr instanceof Error ? htmlErr.message : String(htmlErr);
        throw new BadRequestException(`mtop 采集失败：${mtopError}；HTML 回退也失败：${htmlMsg}`);
      }
    }
  }

  private async persist(tenantId: string, sourceUrl: string, parsed: ParsedProduct) {
    const product = await this.prisma.collectedProduct.create({
      data: {
        tenantId,
        source: parsed.source,
        sourceUrl,
        externalId: parsed.externalId,
        title: parsed.title,
        description: parsed.description,
        imageUrls: parsed.imageUrls as unknown as Prisma.InputJsonValue,
        detailImages: (parsed.detailImages ?? []) as unknown as Prisma.InputJsonValue,
        status: 'READY',
        skus: {
          create: parsed.skus.map((s) => ({
            name: s.name,
            imageUrl: s.imageUrl,
            sourcePrice: new Prisma.Decimal(Number(s.sourcePrice) || 0),
            retailPrice: new Prisma.Decimal(Number(s.sourcePrice) || 0),
            stock: s.stock,
            attributes: (s.attributes ?? []) as unknown as Prisma.InputJsonValue,
          })),
        },
      },
      include: { skus: true },
    });
    return this.toDto(product);
  }

  list(tenantId: string) {
    return this.prisma.collectedProduct.findMany({
      where: { tenantId },
      include: { skus: true },
      orderBy: { createdAt: 'desc' },
    }).then((rows) => rows.map((r) => this.toDto(r)));
  }

  async get(tenantId: string, id: string) {
    const row = await this.prisma.collectedProduct.findFirst({
      where: { id, tenantId },
      include: { skus: true },
    });
    if (!row) throw new NotFoundException('采集商品不存在');
    return this.toDto(row);
  }

  /** 租户改价：更新 SKU 零售价（成本价保留）。 */
  async updateRetailPrice(tenantId: string, skuId: string, retailPrice: number) {
    if (!Number.isFinite(retailPrice) || retailPrice < 0) {
      throw new BadRequestException('零售价必须为非负数字');
    }
    const sku = await this.prisma.collectedSku.findFirst({
      where: { id: skuId, product: { tenantId } },
    });
    if (!sku) throw new NotFoundException('SKU 不存在');
    await this.prisma.collectedSku.update({
      where: { id: skuId },
      data: { retailPrice: new Prisma.Decimal(retailPrice) },
    });
    return this.get(tenantId, sku.productId);
  }

  async remove(tenantId: string, id: string) {
    await this.prisma.collectedProduct.deleteMany({ where: { id, tenantId } });
    return { success: true };
  }

  private toDto(row: {
    id: string;
    source: string;
    sourceUrl: string;
    externalId: string | null;
    title: string;
    description: string | null;
    imageUrls: unknown;
    detailImages?: unknown;
    status: string;
    error: string | null;
    createdAt: Date;
    updatedAt: Date;
    skus: Array<{
      id: string;
      name: string;
      imageUrl: string | null;
      sourcePrice: Prisma.Decimal;
      retailPrice: Prisma.Decimal;
      stock: number;
      attributes?: unknown;
    }>;
  }) {
    return {
      id: row.id,
      source: row.source,
      sourceUrl: row.sourceUrl,
      externalId: row.externalId,
      title: row.title,
      description: row.description,
      imageUrls: Array.isArray(row.imageUrls) ? row.imageUrls : [],
      detailImages: Array.isArray(row.detailImages) ? row.detailImages : [],
      status: row.status,
      error: row.error,
      createdAt: row.createdAt,
      updatedAt: row.updatedAt,
      skus: row.skus.map((s) => ({
        id: s.id,
        name: s.name,
        imageUrl: s.imageUrl,
        sourcePrice: s.sourcePrice.toString(),
        retailPrice: s.retailPrice.toString(),
        stock: s.stock,
        attributes: Array.isArray(s.attributes) ? s.attributes : [],
      })),
    };
  }
}

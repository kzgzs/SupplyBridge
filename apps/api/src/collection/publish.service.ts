// SupplyBridge (c) 2026 www.djkz.top | 开发者: 微信 XTZDDJ / QQ 248197309 / admin@djkz.top
import { BadRequestException, Injectable } from '@nestjs/common';
import { createHmac } from 'node:crypto';
import { PrismaService } from '../prisma/prisma.service';

interface PublishTarget {
  platform: string;
  siteUrl?: string;
  webhookSecret?: string;
  apiKey?: string;
  baseUrl?: string;
  token?: string;
}

@Injectable()
export class PublishService {
  constructor(private readonly prisma: PrismaService) {}

  /** 把采集商品发布到指定商店（WooCommerce 走插件端点；自定义商城走 REST 契约）。 */
  async publish(tenantId: string, collectedId: string, storeId: string) {
    const collected = await this.prisma.collectedProduct.findFirst({
      where: { id: collectedId, tenantId },
      include: { skus: true },
    });
    if (!collected) throw new BadRequestException('采集商品不存在');

    const store = await this.prisma.store.findFirst({ where: { id: storeId, tenantId } });
    if (!store) throw new BadRequestException('商店不存在或不属于当前租户');

    const settings = (store.settings ?? {}) as Record<string, unknown>;

    if (store.platform === 'WOOCOMMERCE') {
      const siteUrl = String(settings.siteUrl ?? '').replace(/\/+$/, '');
      if (!siteUrl) throw new BadRequestException('该 WooCommerce 商店未记录站点地址，无法发布');
      await this.publishToWoo(siteUrl, store, collected);
    } else if (store.platform === 'GENERIC' || store.platform === 'MANUAL') {
      await this.publishToCustom(settings, collected);
    } else {
      throw new BadRequestException(`暂不支持发布到 ${store.platform} 商城`);
    }

    await this.prisma.collectedProduct.update({
      where: { id: collected.id },
      data: { status: 'PUBLISHED' },
    });

    return { published: true, storeId, productId: collected.id };
  }

  /** 通过 WP 插件新增的「商品接收」端点发布（HMAC 签名，复用 webhookSecret）。 */
  private async publishToWoo(
    siteUrl: string,
    store: { webhookSecret: string | null; apiKey: string | null },
    collected: {
      sourceUrl: string;
      title: string;
      description: string | null;
      imageUrls: unknown;
      detailImages?: unknown;
      skus: Array<{ name: string; imageUrl: string | null; sourcePrice: { toString(): string }; retailPrice: { toString(): string }; stock: number; attributes?: unknown }>;
    },
  ) {
    if (!store.webhookSecret || !store.apiKey) {
      throw new BadRequestException('该商店缺少 webhookSecret/apiKey，无法调用插件发布端点');
    }
    const body = JSON.stringify({
      sourceUrl: collected.sourceUrl,
      title: collected.title,
      description: collected.description ?? '',
      images: Array.isArray(collected.imageUrls) ? collected.imageUrls : [],
      detailImages: Array.isArray(collected.detailImages) ? collected.detailImages : [],
      skus: collected.skus.map((s) => ({
        name: s.name,
        imageUrl: s.imageUrl ?? '',
        regularPrice: s.retailPrice.toString(),
        sourcePrice: s.sourcePrice.toString(),
        stock: s.stock,
        attributes: Array.isArray(s.attributes) ? s.attributes : [],
      })),
    });
    const signature = 'sha256=' + createHmac('sha256', store.webhookSecret).update(body).digest('hex');

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 120_000);
    try {
      const res = await fetch(`${siteUrl}/wp-json/supplybridge/v1/products`, {
        method: 'POST',
        signal: controller.signal,
        headers: {
          'Content-Type': 'application/json',
          'X-SupplyBridge-Signature': signature,
          'X-SupplyBridge-Api-Key': store.apiKey,
        },
        body,
      });
      if (!res.ok) {
        const text = await res.text().catch(() => '');
        throw new BadRequestException(`插件发布失败（HTTP ${res.status}）：${text || '未知错误'}`);
      }
    } catch (error) {
      if (error instanceof BadRequestException) throw error;
      if ((error as Error)?.name === 'AbortError') throw new BadRequestException('发布超时');
      throw new BadRequestException(`发布失败：${(error as Error)?.message ?? '未知错误'}`);
    } finally {
      clearTimeout(timer);
    }
  }

  /** 发布到自定义商城（复用自定义供应链渠道 REST 契约，此处仅示意创建商品记录）。 */
  private async publishToCustom(
    settings: Record<string, unknown>,
    collected: { title: string },
  ) {
    const baseUrl = String(settings.baseUrl ?? '').replace(/\/+$/, '');
    if (!baseUrl) throw new BadRequestException('自定义商城未配置地址');
    // 自定义商城商品创建走渠道契约；此处调用方需实现 products 写接口，先做存在性校验。
    throw new BadRequestException(`自定义商城「${collected.title}」发布需对方实现商品写入接口，暂未接入`);
  }
}

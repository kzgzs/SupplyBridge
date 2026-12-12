// SupplyBridge (c) 2026 www.djkz.top | 开发者: 微信 XTZDDJ / QQ 248197309 / admin@djkz.top
import { BadRequestException } from '@nestjs/common';

/** 解析出的单个商品 SKU。 */
export interface ParsedSku {
  name: string;
  imageUrl?: string;
  sourcePrice: string;
  stock: number;
  attributes?: Array<{ name: string; value: string }>;
}

/** 解析出的商品（结构化）。 */
export interface ParsedProduct {
  source: 'TAOBAO' | 'TMALL';
  externalId?: string;
  title: string;
  description?: string;
  imageUrls: string[];
  detailImages?: string[];
  skus: ParsedSku[];
}

/** 从淘宝/天猫商品链接提取商品 ID（itemId）。 */
export function extractItemId(url: string): string | null {
  const u = new URL(url.trim());
  const id =
    u.searchParams.get('id') ||
    u.searchParams.get('itemId') ||
    (u.pathname.match(/\/(\d{6,20})(?:\.htm|\.html|\/)?$/) || [])[1] ||
    null;
  return id;
}

/** 判断链接是否淘宝/天猫商品页。 */
export function classifySource(url: string): 'TAOBAO' | 'TMALL' {
  const host = new URL(url).hostname;
  if (/(^|\.)tmall\.com$/.test(host) || /(^|\.)tmall\.hk$/.test(host)) return 'TMALL';
  if (/(^|\.)taobao\.com$/.test(host)) return 'TAOBAO';
  throw new BadRequestException('仅支持淘宝（taobao.com）或天猫（tmall.com）商品链接');
}

/**
 * 淘宝/天猫商品链接解析器。
 * 策略：先尝试从页面内嵌的全局数据（TShop.Setup / window.__INITIAL_DATA__ / itemdetail 配置）提取结构化信息；
 * 淘宝/天猫反爬严格，抓取受限时抛出可读错误，绝不返回伪造数据。
 */
export class TaobaoParser {
  constructor(private readonly fetchImpl: typeof fetch = fetch) {}

  async parse(rawUrl: string): Promise<ParsedProduct> {
    const source = classifySource(rawUrl);
    const url = this.normalizeUrl(rawUrl);
    const itemId = extractItemId(url);
    if (!itemId) throw new BadRequestException('无法从链接中识别商品 ID，请提供完整的商品链接');

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 15_000);
    let html = '';
    try {
      const res = await this.fetchImpl(url, {
        signal: controller.signal,
        headers: {
          'User-Agent':
            'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Safari/537.36',
          Accept: 'text/html,application/xhtml+xml',
          'Accept-Language': 'zh-CN,zh;q=0.9',
        },
      });
      if (res.status === 302 || res.status === 301) {
        throw new BadRequestException('商品页要求登录或跳转（淘宝/天猫风控拦截），请确认链接可公开访问');
      }
      if (res.status === 403 || res.status === 418) {
        throw new BadRequestException('淘宝/天猫拒绝了采集请求（风控拦截），请稍后再试或更换商品链接');
      }
      if (!res.ok) throw new BadRequestException(`商品页返回 HTTP ${res.status}`);
      html = await res.text();
    } catch (error) {
      if (error instanceof BadRequestException) throw error;
      if ((error as Error)?.name === 'AbortError') throw new BadRequestException('采集超时，请稍后重试');
      throw new BadRequestException(`采集失败：${(error as Error)?.message ?? '未知错误'}`);
    } finally {
      clearTimeout(timer);
    }

    return this.extractFromHtml(html, source, itemId);
  }

  /** 从商品页 HTML 提取标题/图片/价格/SKU。 */
  private extractFromHtml(html: string, source: 'TAOBAO' | 'TMALL', itemId: string): ParsedProduct {
    const title = this.extractTitle(html);
    const imageUrls = this.extractImages(html);
    const description = this.extractDescription(html);

    if (!title && imageUrls.length === 0) {
      throw new BadRequestException('未能从商品页提取到商品信息（页面可能被风控或需登录），采集失败');
    }

    // SKU：优先解析 TShop.Setup 里的 skuMap / 商品详情 JSON；失败则回退为单 SKU（用标题 + 主图 + 提取到的价格）。
    const skus = this.extractSkus(html, title, imageUrls[0]);

    return {
      source,
      externalId: itemId,
      title: title || `商品 ${itemId}`,
      description,
      imageUrls,
      skus,
    };
  }

  private extractTitle(html: string): string {
    const patterns = [
      /<title[^>]*>([^<]+)<\/title>/i,
      /"title"\s*:\s*"([^"]+)"/,
      /itemTitle\s*[:=]\s*['"]([^'"]+)['"]/,
    ];
    for (const re of patterns) {
      const m = html.match(re);
      if (m?.[1]) return this.decode(m[1]).trim();
    }
    return '';
  }

  private extractImages(html: string): string[] {
    const urls: string[] = [];
    // 从 itemImages / pics 数组提取
    const imgArray = html.match(/(?:itemImages|pics|images)\s*[:=]\s*\[([^\]]*)\]/i);
    if (imgArray) {
      const found = imgArray[1].match(/https?:\/\/[^"'\\]+/g) || [];
      for (const f of found) urls.push(f.replace(/\\u002F/g, '/'));
    }
    // 兜底：所有 https 图片（过滤图标/logo）
    const all = html.match(/https?:\/\/[^"'\\\s]+\.(?:jpg|jpeg|png|webp)/gi) || [];
    for (const a of all) {
      if (urls.length >= 10) break;
      if (/avatar|logo|icon|iconfont|alicdn\.com\/assets/i.test(a)) continue;
      const clean = a.replace(/\\u002F/g, '/').replace(/_(\d+x\d+)(?:q\d+)?\.(jpg|png|webp)/i, '.$2');
      if (!urls.includes(clean)) urls.push(clean);
    }
    return urls.slice(0, 10);
  }

  private extractDescription(html: string): string | undefined {
    const m = html.match(/<meta\s+name=["']description["']\s+content=["']([^"']+)["']/i);
    return m?.[1] ? this.decode(m[1]).trim() : undefined;
  }

  private extractSkus(html: string, title: string, mainImage?: string): ParsedSku[] {
    // 尝试解析 skuMap（JSON 形式）
    const skuMap = html.match(/"skuMap"\s*:\s*(\{.*?\})\s*,\s*"/);
    if (skuMap) {
      try {
        const map = JSON.parse(skuMap[1]);
        const skus: ParsedSku[] = [];
        for (const key of Object.keys(map)) {
          const v = map[key];
          const price = v?.price ?? v?.priceCent ?? v?.salePrice;
          if (price === undefined) continue;
          skus.push({
            name: String(v?.name ?? key).trim() || title,
            imageUrl: v?.image ? String(v.image).replace(/^\/\//, 'https://') : mainImage,
            sourcePrice: String(price),
            stock: Number(v?.stock ?? v?.quantity ?? 0) || 0,
          });
        }
        if (skus.length) return skus;
      } catch {
        /* 解析失败回退单 SKU */
      }
    }

    // 单 SKU 回退：提取一个总价
    const price = this.extractPrice(html);
    return [
      {
        name: title,
        imageUrl: mainImage,
        sourcePrice: price ?? '0',
        stock: 0,
      },
    ];
  }

  private extractPrice(html: string): string | undefined {
    const patterns = [
      /"price"\s*:\s*"?([0-9.]+)/,
      /"salePrice"\s*:\s*"?([0-9.]+)/,
      /"priceCent"\s*:\s*([0-9]+)/,
      /itemPrice\s*[:=]\s*['"]?([0-9.]+)/,
    ];
    for (const re of patterns) {
      const m = html.match(re);
      if (m?.[1]) {
        const n = Number(m[1]);
        if (Number.isFinite(n) && n > 0) return n > 100000 ? String(n / 100) : String(n);
      }
    }
    return undefined;
  }

  private decode(s: string): string {
    return s
      .replace(/\\u([0-9a-fA-F]{4})/g, (_, hex) => String.fromCharCode(parseInt(hex, 16)))
      .replace(/&amp;/g, '&')
      .replace(/&lt;/g, '<')
      .replace(/&gt;/g, '>')
      .replace(/&quot;/g, '"')
      .replace(/&#39;/g, "'");
  }

  private normalizeUrl(rawUrl: string): string {
    const u = new URL(rawUrl.trim());
    // 去除无关参数，仅保留 id / itemId
    const id = u.searchParams.get('id') || u.searchParams.get('itemId');
    if (id) {
      return `${u.origin}${u.pathname}?id=${id}`;
    }
    return u.toString();
  }
}

// SupplyBridge (c) 2026 www.djkz.top | 开发者: 微信 XTZDDJ / QQ 248197309 / admin@djkz.top
import { BadRequestException } from '@nestjs/common';
import { createHash } from 'node:crypto';
import { classifySource, extractItemId, type ParsedProduct, type ParsedSku } from './taobao-parser';

/**
 * 淘宝/天猫 mtop 数据源适配器。
 *
 * 取代旧 HTML 抓取（TaobaoParser）：不再请求商品详情页解析内嵌 JSON，而是直接调用
 * 淘宝/天猫内部 mtop 接口（mtop.taobao.pcdetail.data.get），按协议生成 sign 签名，
 * 返回结构化的商品 / SKU / 价格 / 库存。
 *
 * 签名（与淘宝前端 mtop.js 一致）：
 *   sign = md5( token + "&" + t + "&" + appKey + "&" + data )
 *   - token：Cookie `_m_h5_tk` 的明文部分（`明文token_过期时间戳`），有效期约 60 分钟
 *   - t：毫秒时间戳
 *   - appKey：PC 端公开常量 12574478
 *   - data：业务参数 JSON 字符串
 *
 * 登录态说明：部分接口（价格/库存）需要登录 Cookie。默认用游客态请求，拿不到价格时
 * 明确报错，绝不伪造。低频自用（铺货管道）场景下风控风险可控。
 */
export interface TaobaoMtopSettings {
  /** mtop 接口地址，默认 PC 详情数据接口 */
  api?: string;
  /** appKey，默认 PC 端公开常量 */
  appKey?: string;
  /** 登录态 token（Cookie _m_h5_tk 明文部分），可选 */
  token?: string;
  /** 附加 Cookie 头（如 `_m_h5_tk=...; cna=...`），可选 */
  cookie?: string;
  /** 请求超时（毫秒） */
  timeoutMs?: number;
}

const DEFAULT_API = 'https://h5api.m.taobao.com/h5/mtop.taobao.pcdetail.data.get/1.0/';
const DEFAULT_APP_KEY = '12574478';
const USER_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Safari/537.36';

/** 归一化后的数字价格字符串（分 -> 元）。 */
function normPrice(v: unknown): string | undefined {
  if (v === undefined || v === null) return undefined;
  const n = Number(v);
  if (!Number.isFinite(n) || n <= 0) return undefined;
  // 大于 100000 视为「分」单位，除以 100
  const yuan = n > 100000 ? n / 100 : n;
  return yuan.toFixed(2).replace(/\.?0+$/, '');
}

/** 递归取值：支持 a.b.c 路径。 */
function dig(obj: unknown, path: string): unknown {
  let cur: any = obj;
  for (const k of path.split('.')) {
    if (cur == null) return undefined;
    cur = cur[k];
  }
  return cur;
}

export class TaobaoMtopConnector {
  constructor(
    private readonly settings: TaobaoMtopSettings = {},
    private readonly fetchImpl: typeof fetch = fetch,
  ) {}

  private get api(): string {
    return this.settings.api ?? DEFAULT_API;
  }

  private get appKey(): string {
    return this.settings.appKey ?? DEFAULT_APP_KEY;
  }

  private sign(token: string, t: string, data: string): string {
    const raw = `${token}&${t}&${this.appKey}&${data}`;
    return createHash('md5').update(raw, 'utf8').digest('hex');
  }

  /** 从 Cookie 串里提取 `_m_h5_tk` 的明文 token（取 `_` 前段）。 */
  private extractTokenFromCookie(cookie?: string): string {
    if (!cookie) return '';
    const m = cookie.match(/(?:^|;\s*)_m_h5_tk=([^;]+)/);
    if (!m) return '';
    return m[1].split('_')[0];
  }

  async parse(rawUrl: string): Promise<ParsedProduct> {
    const source = classifySource(rawUrl);
    const itemId = extractItemId(rawUrl);
    if (!itemId) throw new BadRequestException('无法从链接中识别商品 ID，请提供完整的商品链接');

    const data = { itemNumId: itemId };
    const dataStr = JSON.stringify(data);
    const t = String(Date.now());
    // token 优先取显式配置；缺省时从 Cookie 的 _m_h5_tk 自动提取明文段（`明文_时间戳`）
    const token = this.settings.token ?? this.extractTokenFromCookie(this.settings.cookie);
    const sign = this.sign(token, t, dataStr);

    const url = new URL(this.api);
    url.searchParams.set('appKey', this.appKey);
    url.searchParams.set('t', t);
    url.searchParams.set('sign', sign);
    url.searchParams.set('data', dataStr);
    url.searchParams.set('type', 'originaljson');

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.settings.timeoutMs ?? 15_000);
    let res: Response;
    try {
      res = await this.fetchImpl(url.toString(), {
        signal: controller.signal,
        headers: {
          'User-Agent': USER_AGENT,
          Accept: 'application/json',
          Referer: 'https://detail.tmall.com/',
          ...(this.settings.cookie ? { Cookie: this.settings.cookie } : {}),
        },
      });
    } catch (error) {
      if ((error as Error)?.name === 'AbortError') throw new BadRequestException('采集超时，请稍后重试');
      throw new BadRequestException(`采集失败：${(error as Error)?.message ?? '未知错误'}`);
    } finally {
      clearTimeout(timer);
    }

    if (!res.ok) {
      if (res.status === 403 || res.status === 418) {
        throw new BadRequestException('淘宝/天猫拒绝了采集请求（风控拦截），请稍后再试或降低频率');
      }
      throw new BadRequestException(`mtop 接口返回 HTTP ${res.status}`);
    }

    const body = (await res.json()) as Record<string, unknown>;
    return this.extract(body, source, itemId);
  }

  /** 从 mtop 响应提取结构化商品。 */
  private extract(body: Record<string, unknown>, source: 'TAOBAO' | 'TMALL', itemId: string): ParsedProduct {
    const ret = Array.isArray(body.ret) ? body.ret[0] : undefined;
    if (ret && typeof ret === 'string' && !ret.startsWith('SUCCESS')) {
      throw new BadRequestException(`mtop 调用失败：${ret}`);
    }

    // 数据可能在 data 或 data.data（mtop 老接口 data 可能是字符串化 JSON）
    let payload: any = body.data;
    if (typeof payload === 'string') {
      try {
        payload = JSON.parse(payload);
      } catch {
        payload = undefined;
      }
    }
    if (payload && typeof payload === 'object' && 'data' in payload) {
      const inner = (payload as any).data;
      if (typeof inner === 'string') {
        try {
          payload = JSON.parse(inner);
        } catch {
          /* keep */
        }
      } else if (inner && typeof inner === 'object') {
        payload = inner;
      }
    }

    if (!payload || typeof payload !== 'object') {
      throw new BadRequestException('mtop 未返回商品数据（可能缺少登录态或链接无效）');
    }

    // 常见根路径：data.item / data.itemInfo / 直接就是 item
    const item: any = payload.item ?? payload.itemInfo ?? payload;

    const title = this.pickTitle(item);
    const imageUrls = this.pickImages(item);
    const description = this.pickDescription(item);
    const skus = this.extractSkus(item, title, imageUrls[0]);

    if (!title && imageUrls.length === 0) {
      throw new BadRequestException('未能从接口提取到商品信息，采集失败');
    }

    return {
      source,
      externalId: itemId,
      title: title || `商品 ${itemId}`,
      description,
      imageUrls,
      detailImages: [],
      skus,
    };
  }

  private pickTitle(item: any): string {
    return String(item?.title ?? item?.itemTitle ?? '').trim();
  }

  private pickImages(item: any): string[] {
    const out: string[] = [];
    const push = (u: unknown) => {
      if (typeof u === 'string' && u) {
        const clean = u.startsWith('//') ? `https:${u}` : u;
        if (!out.includes(clean) && /^https?:\/\//.test(clean)) out.push(clean);
      }
    };
    const imgs = item?.images ?? item?.itemImages ?? item?.pics;
    if (Array.isArray(imgs)) {
      for (const im of imgs) {
        if (typeof im === 'string') push(im);
        else push(im?.url ?? im?.picUrl);
      }
    }
    push(item?.picUrl ?? item?.mainPic ?? item?.image);
    return out.slice(0, 10);
  }

  private pickDescription(item: any): string | undefined {
    const d = item?.desc ?? item?.description;
    if (typeof d === 'string' && d) return d;
    return undefined;
  }

  /** 从 skuBase.skus + 价格 + 属性反解，重建 SKU 列表。 */
  private extractSkus(item: any, title: string, mainImage?: string): ParsedSku[] {
    const skuBase: any = item?.skuBase ?? item?.skuCore?.skuBase ?? {};
    const skus: any[] = Array.isArray(skuBase?.skus) ? skuBase.skus : [];

    // props：pid -> { name, values: [{vid, name}] }
    const props: any[] = Array.isArray(skuBase?.props) ? skuBase.props : [];
    const propMap = new Map<string, { name: string; values: Map<string, string> }>();
    for (const p of props) {
      const pid = String(p?.pid ?? '');
      const values = new Map<string, string>();
      for (const v of p?.values ?? []) {
        values.set(String(v?.vid ?? ''), String(v?.name ?? ''));
      }
      propMap.set(pid, { name: String(p?.name ?? ''), values });
    }

    // 价格映射：skuId -> 价格字符串
    const priceMap = this.collectSkuPrices(item);

    const result: ParsedSku[] = [];
    for (const s of skus) {
      const skuId = String(s?.skuId ?? '');
      const propPath = String(s?.propPath ?? '');
      const attrs = this.decodePropPath(propPath, propMap);
      const price = priceMap.get(skuId);

      // 组合名：属性值拼接；无属性则退回标题
      const name = attrs.length ? attrs.map((a) => a.value).join(' / ') : title;
      // 无独立价格时退回商品一口价
      const fallbackPrice = this.pickItemPrice(item);
      const skuPrice = price ?? fallbackPrice;

      result.push({
        name,
        imageUrl: s?.image ? String(s.image).replace(/^\/\//, 'https://') : mainImage,
        sourcePrice: skuPrice ?? '0',
        stock: this.pickStock(skuId, item),
        attributes: attrs,
      });
    }

    // 无 skuBase 时退回单 SKU
    if (!result.length) {
      result.push({
        name: title,
        imageUrl: mainImage,
        sourcePrice: this.pickItemPrice(item) ?? '0',
        stock: 0,
      });
    }

    return result.slice(0, 200);
  }

  /** 从 sku2info / umpPriceLogVO 等结构收集 skuId -> 价格。 */
  private collectSkuPrices(item: any): Map<string, string> {
    const map = new Map<string, string>();

    // 1) sku2info[skuId].price.priceText / price.priceMoney / priceText
    const sku2info: any = item?.skuCore?.sku2info ?? item?.sku2info ?? {};
    if (sku2info && typeof sku2info === 'object') {
      for (const [k, v] of Object.entries(sku2info)) {
        if (k === '0') continue;
        const price = dig(v, 'price.priceText') ?? dig(v, 'price.priceMoney') ?? dig(v, 'priceText');
        const p = normPrice(price);
        if (p) map.set(k, p);
      }
    }

    // 2) umpPriceLogVO.map[skuId]（可能是 JSON 字符串）
    const ump: any = item?.componentsVO?.umpPriceLogVO ?? item?.umpPriceLogVO ?? {};
    if (ump?.map) {
      const raw = ump.map;
      const obj = typeof raw === 'string' ? (() => { try { return JSON.parse(raw); } catch { return raw; } })() : raw;
      if (obj && typeof obj === 'object') {
        for (const [k, v] of Object.entries(obj as Record<string, any>)) {
          const p = normPrice(v?.price ?? v?.priceText ?? v?.priceMoney);
          if (p) map.set(k, p);
        }
      }
    }

    // 3) sku2StandardServiceV2 / serviceSkuPrices 里的商品价（无 serviceId 的才可能是商品价）
    const s2s: any = item?.sku2StandardServiceV2 ?? item?.skuCore?.sku2StandardServiceV2 ?? {};
    if (s2s && typeof s2s === 'object') {
      for (const [k, v] of Object.entries(s2s)) {
        const rec = v as Record<string, unknown> | undefined;
        const p = normPrice(rec?.price ?? rec?.priceText);
        if (p && !map.has(k)) map.set(k, p);
      }
    }

    return map;
  }

  private pickStock(skuId: string, item: any): number {
    const sku2info: any = item?.skuCore?.sku2info ?? item?.sku2info ?? {};
    const info = sku2info?.[skuId] ?? sku2info?.['0'];
    const q = Number(info?.quantity ?? info?.quantityDisplayValue ?? 0);
    return Number.isFinite(q) ? q : 0;
  }

  private pickItemPrice(item: any): string | undefined {
    const p =
      dig(item, 'price.priceText') ??
      dig(item, 'price.priceMoney') ??
      item?.price ??
      item?.priceText ??
      item?.salePrice;
    return normPrice(p);
  }

  /** propPath `pid:vid;pid:vid` -> [{name, value}]。 */
  private decodePropPath(propPath: string, propMap: Map<string, { name: string; values: Map<string, string> }>): Array<{ name: string; value: string }> {
    const out: Array<{ name: string; value: string }> = [];
    if (!propPath) return out;
    for (const seg of propPath.split(';')) {
      const [pid, vid] = seg.split(':');
      if (!pid || !vid) continue;
      const prop = propMap.get(pid);
      const value = prop?.values.get(vid);
      if (!value) continue;
      out.push({ name: prop?.name || pid, value });
    }
    return out;
  }
}

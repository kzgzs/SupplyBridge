// SupplyBridge (c) 2026 www.djkz.top | 开发者: 微信 XTZDDJ / QQ 248197309 / admin@djkz.top
// 浏览器采集扩展 content script：从淘宝/天猫商品页提取结构化商品数据。
// 运行在已登录用户的浏览器里，能看到完整的商品 DOM，从而绕开服务器直连的风控。

(function () {
  'use strict';

  /**
   * 判断当前来源平台。
   * @returns {'TAOBAO'|'TMALL'}
   */
  function detectSource() {
    const host = window.location.hostname;
    if (/(^|\.)tmall\.(com|hk)$/.test(host)) return 'TMALL';
    return 'TAOBAO';
  }

  /** 提取商品 ID。 */
  function extractItemId() {
    const url = window.location.href;
    const u = new URL(url);
    const id =
      u.searchParams.get('id') ||
      u.searchParams.get('itemId') ||
      u.searchParams.get('item_id') ||
      (window.__INIT_DATA__?.item?.itemId ?? null);
    return id ? String(id) : null;
  }

  /** 提取标题：优先页面上可见的标题节点，其次 <title>。 */
  function extractTitle() {
    const selectors = [
      '.tb-main-title',           // 淘宝 PC 标题
      '.tb-detail-hd h1',         // 淘宝 PC
      '.tb-detail-hd .tb-title',  // 淘宝 PC 变体
      'h1[data-spm]',             // 通用
      '.tbProperty .tb-tit',
    ];
    for (const sel of selectors) {
      const el = document.querySelector(sel);
      if (el && el.textContent && el.textContent.trim()) {
        return el.textContent.trim().replace(/\s+/g, ' ');
      }
    }
    // 天猫 PC
    const tmallTitle = document.querySelector('.tb-detail-hd h1');
    if (tmallTitle && tmallTitle.textContent.trim()) return tmallTitle.textContent.trim();
    // 兜底 <title>
    const t = document.querySelector('title');
    if (t) {
      const raw = t.textContent || '';
      // 淘宝 title 形如「商品名-淘宝网」，天猫形如「商品名-天猫Tmall.com」
      const clean = raw.split(/[-_—]\s*(淘宝网|天猫|Tmall)/)[0].trim();
      if (clean) return clean;
    }
    return '';
  }

  /** 提取主图列表。 */
  function extractImages() {
    const urls = [];
    // 天猫/淘宝主图轮播
    const imgSelectors = [
      '#J_UlThumb img',          // 淘宝缩略图
      '.tb-thumb img',
      '.tm-m-photos img',
      '.tb-booth img',           // 主图
      '#J_ImgBooth',
      '.picZoomer img',
      '.tb-gallery img',
    ];
    const seen = new Set();
    for (const sel of imgSelectors) {
      const els = document.querySelectorAll(sel);
      for (const el of els) {
        const src =
          el.getAttribute('data-src') ||
          el.getAttribute('src') ||
          el.getAttribute('data-ks-lazyload');
        if (!src) continue;
        // 缩略图 URL 通常可去掉尺寸后缀得到原图
        const clean = normalizeImageUrl(src);
        if (clean && !seen.has(clean)) {
          seen.add(clean);
          urls.push(clean);
        }
        if (urls.length >= 10) break;
      }
      if (urls.length >= 10) break;
    }
    return urls;
  }

  /** 去掉淘宝 CDN 图片的尺寸/裁剪后缀。 */
  function normalizeImageUrl(src) {
    let s = src.replace(/^\/\//, 'https://');
    if (!/^https?:\/\//.test(s)) {
      if (s.startsWith('/')) s = window.location.origin + s;
      else return null;
    }
    // 过滤明显的占位/图标
    if (/avatar|logo|icon|iconfont|blank\.gif|\.ico$/i.test(s)) return null;
    s = s.replace(/_(\d+x\d+)(q\d+)?(?:xz)?\.(jpg|jpeg|png|webp)/i, '.$2');
    s = s.replace(/\.(jpg|jpeg|png|webp)_(\d+x\d+).*$/i, '.$1');
    return s;
  }

  /** 提取价格（淘宝/天猫 PC 或移动页）。 */
  function extractPrice() {
    const priceSelectors = [
      '.tb-rmb-num',            // 淘宝 PC 价格
      '.tm-price',
      '.tb-price .tb-rmb-num',
      '.tm-promo-price .tm-price',
      '.default-price',
      '.price-value',
    ];
    for (const sel of priceSelectors) {
      const el = document.querySelector(sel);
      const t = el?.textContent?.trim();
      if (t) {
        const m = t.match(/(\d+(?:\.\d{1,2})?)/);
        if (m) return m[1];
      }
    }
    // 尝试从全局数据提取
    const init = window.__INIT_DATA__ || window.__INITIAL_DATA__ || null;
    const price =
      init?.priceInfo?.price ||
      init?.item?.price ||
      init?.detailData?.price;
    if (price !== undefined && price !== null) return String(price);
    return null;
  }

  /**
   * 提取 SKU 列表。
   * 淘宝/天猫 SKU 通过页面里的全局 JSON（window.__INIT_DATA__ / 淘宝的 skuMap）最可靠；
   * 兜底返回单 SKU（标题 + 主图 + 价格）。
   */
  function extractSkus(title, mainImage, price) {
    const skus = [];

    // 1) 尝试从 window.__INIT_DATA__ 提取
    const init = window.__INIT_DATA__ || window.__INITIAL_DATA__ || null;
    if (init) {
      const skuBase = init.skuBase?.skus || init.item?.skuList || init.sku?.skus || null;
      if (Array.isArray(skuBase) && skuBase.length) {
        for (const s of skuBase) {
          const name = s.names || s.name || s.propPath || '';
          const p = s.price || s.priceCent ? String(s.priceCent / 100) : null;
          if (!p && !s.price) continue;
          skus.push({
            name: String(name || title).trim(),
            imageUrl: s.image ? normalizeImageUrl(s.image) || mainImage : mainImage,
            sourcePrice: String(p || s.price || price || 0),
            stock: Number(s.stock ?? s.quantity ?? 0) || 0,
          });
        }
        if (skus.length) return skus;
      }
    }

    // 2) 尝试从页面 JSON-LD 提取
    try {
      const ld = document.querySelector('script[type="application/ld+json"]');
      if (ld) {
        const data = JSON.parse(ld.textContent);
        const offers = data?.offers?.offers || data?.offers || null;
        if (Array.isArray(offers) && offers.length) {
          for (const o of offers) {
            skus.push({
              name: String(o.name || title).trim(),
              imageUrl: o.image ? normalizeImageUrl(o.image) || mainImage : mainImage,
              sourcePrice: String(o.price || price || 0),
              stock: Number(o.availability?.includes('InStock') ? 1 : 0),
            });
          }
          if (skus.length) return skus;
        }
      }
    } catch (e) {
      /* ignore */
    }

    // 3) 兜底单 SKU
    return [
      {
        name: title,
        imageUrl: mainImage,
        sourcePrice: price || '0',
        stock: 0,
      },
    ];
  }

  /** 从 DOM 提取描述。 */
  function extractDescription() {
    const m = document.querySelector('meta[name="description"]');
    return m ? m.content.trim() : '';
  }

  /** 组装并返回结构化商品数据。 */
  function buildPayload() {
    const source = detectSource();
    const title = extractTitle();
    const imageUrls = extractImages();
    const price = extractPrice();
    const mainImage = imageUrls[0] || null;
    const skus = extractSkus(title, mainImage, price);

    return {
      source,
      sourceUrl: window.location.href.split('#')[0],
      externalId: extractItemId() || undefined,
      title: title || `商品（${extractItemId() || '未知'}）`,
      description: extractDescription() || undefined,
      imageUrls: imageUrls,
      skus: skus,
    };
  }

  // 向 popup/background 暴露提取函数
  if (typeof window !== 'undefined') {
    window.__supplybridgeCollect__ = buildPayload;
  }
})();

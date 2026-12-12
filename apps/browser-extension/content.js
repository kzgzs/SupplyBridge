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

  /**
   * 从页面全局 JSON（window.__INIT_DATA__ 等）递归提取图片 URL。
   * 淘宝/天猫把主图列表放在这些全局对象里，比 DOM 更可靠。
   */
  function collectImagesFromObject(obj, out, depth) {
    if (!obj || depth > 6 || out.length >= 20) return;
    if (typeof obj === 'string') {
      const clean = normalizeImageUrl(obj);
      if (clean && !out.includes(clean)) out.push(clean);
      return;
    }
    if (Array.isArray(obj)) {
      for (const v of obj) collectImagesFromObject(v, out, depth + 1);
      return;
    }
    if (typeof obj === 'object') {
      for (const k of Object.keys(obj)) {
        const v = obj[k];
        // 优先命中明确的图片字段
        if (
          /^images?$|^pics?$|^imageUrl$|^imgUrl$|^picUrl$|^mainPic$|^itemImages?$/i.test(k) &&
          typeof v === 'string'
        ) {
          const clean = normalizeImageUrl(v);
          if (clean && !out.includes(clean)) out.push(clean);
          continue;
        }
        collectImagesFromObject(v, out, depth + 1);
      }
    }
  }

  /** 提取主图列表：优先全局 JSON，其次 DOM 全量扫描（最可靠兜底）。 */
  function extractImages() {
    const urls = [];
    const seen = new Set();

    // 1) 从页面全局数据提取
    const initSources = [
      window.__INIT_DATA__,
      window.__INITIAL_DATA__,
      window.__NEXT_DATA__,
      window.g_config,
      window.goldlog,
      window.__TPL_DATA__,
    ];
    const fromJson = [];
    for (const src of initSources) {
      if (!src) continue;
      collectImagesFromObject(src, fromJson, 0);
    }
    for (const u of fromJson) {
      if (!seen.has(u)) {
        seen.add(u);
        urls.push(u);
      }
      if (urls.length >= 10) break;
    }

    // 2) DOM 全量扫描：抓所有已渲染的商品图（主图轮播 + 主图大图）
    //    淘宝/天猫详情页是 SPA，图片异步渲染，DOM 里必然有 img 元素。
    const imgSelectors = [
      '#J_UlThumb img',            // 淘宝缩略图
      '#J_ImgBooth',               // 淘宝主图大图
      '.tb-thumb img',
      '.tb-booth img',
      '.tm-m-photos img',
      '.tm-m-photos img img',
      '.picZoomer img',
      '.tb-gallery img',
      '.PicGallery--content img',
      '.slick-slide img',
      '.icon-goods img',
      '.tb-thumb-wrap img',
      '[class*="gallery"] img',
      '[class*="Gallery"] img',
      '[class*="thumbnail"] img',
      '[class*="Thumbnail"] img',
      '[class*="mainPic"] img',
      '[class*="MainPic"] img',
    ];
    for (const sel of imgSelectors) {
      let els;
      try {
        els = document.querySelectorAll(sel);
      } catch (e) {
        continue;
      }
      for (const el of els) {
        const src =
          el.getAttribute('data-src') ||
          el.getAttribute('data-ks-lazyload') ||
          el.getAttribute('data-lazyload') ||
          el.getAttribute('data-original') ||
          el.getAttribute('src') ||
          el.currentSrc ||
          '';
        if (!src) continue;
        const clean = normalizeImageUrl(src);
        if (clean && !seen.has(clean)) {
          seen.add(clean);
          urls.push(clean);
        }
        if (urls.length >= 10) break;
      }
      if (urls.length >= 10) break;
    }

    // 3) 兜底：扫页面上所有 alicdn 商品图（排除详情描述图，取靠前的）
    if (urls.length === 0) {
      const allImgs = document.querySelectorAll('img');
      for (const el of allImgs) {
        const src =
          el.getAttribute('data-src') ||
          el.getAttribute('data-ks-lazyload') ||
          el.getAttribute('data-lazyload') ||
          el.getAttribute('src') ||
          '';
        const clean = normalizeImageUrl(src);
        if (!clean) continue;
        // 只收阿里 CDN 商品图
        if (!/(alicdn\.com|taobaocdn\.com|tbcdn\.cn)/i.test(clean)) continue;
        if (seen.has(clean)) continue;
        seen.add(clean);
        urls.push(clean);
        if (urls.length >= 10) break;
      }
    }

    return urls.slice(0, 10);
  }

  /** 去掉淘宝 CDN 图片的尺寸/裁剪后缀，兼容 `.jpg_60x60q90.jpg` 与 `_60x60q90.jpg` 两种格式。 */
  function normalizeImageUrl(src) {
    let s = String(src || '').trim();
    if (!s) return null;
    s = s.replace(/^\/\//, 'https://');
    // data: URI 或 base64 直接放弃
    if (s.startsWith('data:')) return null;
    if (!/^https?:\/\//.test(s)) {
      if (s.startsWith('/')) s = window.location.origin + s;
      else return null;
    }
    // 只过滤明确的占位图
    if (/blank\.gif|\.ico$/i.test(s)) return null;
    // 淘宝缩略图后缀：img.alicdn.com/xxx.jpg_60x60q90.jpg → xxx.jpg
    s = s.replace(/\.(jpg|jpeg|png|webp)_?\d+x\d+(?:q\d+)?(?:xz)?\.(jpg|jpeg|png|webp)$/i, '.$1');
    // 也兼容 _60x60q90. 这种下划线开头的旧格式
    s = s.replace(/_(\d+x\d+)(?:q\d+)?(?:xz)?\.(jpg|jpeg|png|webp)$/i, '.$2');
    // 淘宝 CDN 常见裁剪参数
    s = s.replace(/\.(jpg|jpeg|png|webp)!?(?:\d+x\d+|\d+x\d+\.(?:jpg|png)|q\d+|_.*)?$/i, '.$1');
    return s;
  }

  /** 提取价格（淘宝/天猫 PC 或移动页）。 */
  function extractPrice() {
    // 1) 天猫新版 SKU 面板价格（精准，优先）：
    //    highlightPrice=优惠后(到手价)  subPrice=优惠前(原价)  normalPrice=容器
    const subPrice = document.querySelector('[class*="subPrice"], [class*="sub-price"]');
    if (subPrice) {
      const t = subPrice.textContent || '';
      const m = t.match(/[¥￥]\s*(\d+(?:\.\d{1,2})?)/);
      if (m) return m[1]; // 优惠前原价
    }
    const hlPrice = document.querySelector('[class*="highlightPrice"], [class*="highlight-price"]');
    if (hlPrice) {
      const t = hlPrice.textContent || '';
      const m = t.match(/[¥￥]\s*(\d+(?:\.\d{1,2})?)/);
      if (m) return m[1]; // 优惠后到手价
    }

    // 2) 传统淘宝/天猫价格选择器
    const priceSelectors = [
      '.tb-rmb-num',
      '.tm-price',
      '.tb-price .tb-rmb-num',
      '.tm-promo-price .tm-price',
      '.default-price',
      '.price-value',
    ];
    for (const sel of priceSelectors) {
      let els;
      try {
        els = document.querySelectorAll(sel);
      } catch (e) {
        continue;
      }
      for (const el of els) {
        const t = el?.textContent?.trim();
        if (!t) continue;
        const m = t.match(/[¥￥]\s*(\d+(?:\.\d{1,2})?)/) || t.match(/^(\d+(?:\.\d{1,2})?)$/);
        if (m) return m[1];
      }
    }

    // 3) 从全局数据提取
    const init = window.__INIT_DATA__ || window.__INITIAL_DATA__ || null;
    const price =
      init?.priceInfo?.price ||
      init?.item?.price ||
      init?.detailData?.price;
    if (price !== undefined && price !== null) return String(price);

    // 4) 兜底：从 SKU 面板「优惠前/优惠后」文本提取
    const panel = document.querySelector('#SkuPanel_tbpcDetail_ssr2025, [id*="SkuPanel"], .GeneralSkuPanel, [class*="GeneralSkuPanel"]');
    if (panel) {
      const t = panel.textContent || '';
      const m = t.match(/优惠前[^\d]*[¥￥]\s*(\d+(?:\.\d{1,2})?)/) || t.match(/优惠后[^\d]*[¥￥]\s*(\d+(?:\.\d{1,2})?)/);
      if (m) return m[1];
    }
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
          // names 可能是数组（['颜色:红','尺码:M']）或字符串
          const rawName = s.names || s.name || s.propPath || '';
          const name = Array.isArray(rawName) ? rawName.join(' / ') : String(rawName || title).trim();
          // 淘宝价格字段可能是 price（分）或 priceCent（分）或 salePrice（元）
          let priceStr = null;
          if (s.priceCent !== undefined && s.priceCent !== null) {
            priceStr = String(Number(s.priceCent) / 100);
          } else if (s.price !== undefined && s.price !== null) {
            const num = Number(s.price);
            priceStr = String(num > 100000 ? num / 100 : num);
          } else if (s.salePrice !== undefined && s.salePrice !== null) {
            priceStr = String(s.salePrice);
          }
          if (!priceStr) priceStr = price || null;
          if (!priceStr) continue;
          skus.push({
            name: name,
            imageUrl: s.image ? normalizeImageUrl(s.image) || mainImage : mainImage,
            sourcePrice: priceStr,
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

    // 3) 尝试从天猫 SKU 面板 DOM 抓变体（多规格：颜色/尺码等）
    const domSkus = extractSkusFromSkuPanel(title, mainImage, price);
    if (domSkus.length) return domSkus;

    // 4) 兜底单 SKU
    return [
      {
        name: title,
        imageUrl: mainImage,
        sourcePrice: price || '0',
        stock: detectStockFallback(),
      },
    ];
  }

  /**
   * 从天猫/淘宝 SKU 面板 DOM 抓多规格变体。
   *
   * 天猫/淘宝新版 SKU 面板结构（实测）：
   *   #skuOptionsArea.root--xxx
   *     └ div.skuItem--xxx          （每个属性组）
   *         ├ span.f-els-2           → 属性标题（「颜色分类」「尺码」）
   *         └ span.valueItemText--xxx → 选项值（「洛苏粉【冰肌玉骨】」「XS 建议94斤以下」）
   *   干扰项：cornerText（多人加购）、无类名 div（切换大图模式）、quantityTip（有货）需过滤。
   */
  function extractSkusFromSkuPanel(title, mainImage, price) {
    // 定位 SKU 面板（优先新版 #skuOptionsArea，兜底旧结构）
    const panel = document.querySelector(
      '#skuOptionsArea, #SkuPanel_tbpcDetail_ssr2025, [id*="SkuPanel"], .GeneralSkuPanel, [class*="GeneralSkuPanel"], [class*="skuPanel"], [class*="SkuPanel"]'
    );
    if (!panel) return [];

    const dims = [];
    const seenDimNames = new Set();

    // 属性组：优先 .skuItem；新版面板也可能直接平铺 f-els-2 标题
    const groups = panel.querySelectorAll('.skuItem, [class*="skuItem"]');
    const groupEls = groups.length
      ? Array.from(groups)
      : [panel]; // 无 .skuItem 时，退化为整个面板范围内扫

    for (const group of groupEls) {
      // 属性标题：f-els-2（「颜色分类」「尺码」），排除「数量」
      const titleEl = group.querySelector('[class*="f-els-2"]');
      if (!titleEl) continue;
      let dimName = (titleEl.textContent || '').replace(/\s+/g, '').trim();
      if (!dimName) continue;
      if (dimName === '数量') continue; // 「数量」不是变体维度
      if (seenDimNames.has(dimName)) continue;

      // 选项值：valueItemText；过滤 cornerText（多人加购）等干扰
      const optionEls = group.querySelectorAll('[class*="valueItemText"]');
      const values = [];
      for (const opt of optionEls) {
        const cls = typeof opt.className === 'string' ? opt.className : '';
        if (/cornerText/i.test(cls)) continue; // 「多人加购」角标
        const t = (opt.textContent || '').replace(/\s+/g, ' ').trim();
        if (!t) continue;
        // 剔除「郑重承诺丨全新整机丨加购送八年联保」等营销话术伪选项
        if (isPromoOption(t)) continue;
        const cleaned = cleanSkuOptionValue(dimName, t);
        if (!cleaned || values.includes(cleaned)) continue;
        values.push(cleaned);
      }

      // 维度名纠偏：天猫卖家常把「配置一/配置二…」等选项挂到「颜色分类」标签下，
      // 此时该维度实际是「配置」而非「颜色分类」。检测选项值前缀，纠正维度名。
      let finalDimName = dimName;
      if (values.length >= 2 && /颜色分类|颜色|color/i.test(dimName)) {
        const configLike = values.filter((v) => /^配置[一二三四五六七八九十\d]/.test(v)).length;
        // 若多数选项都以「配置N」开头，且没有真实颜色词，纠正为「配置」
        if (configLike >= Math.max(2, Math.floor(values.length / 2)) && !values.some((v) => /色|红|蓝|绿|黑|白|粉|黄|紫|灰|金|银|棕|藏青|卡其/i.test(v) && !/配置/.test(v))) {
          finalDimName = '配置';
        }
      }
      if (seenDimNames.has(finalDimName)) {
        // 同维度名已存在（如纠偏后的「配置」与已有维度重复），合并选项
        const existing = dims.find((d) => d.name === finalDimName);
        if (existing) {
          for (const v of values) if (!existing.values.includes(v)) existing.values.push(v);
        }
        continue;
      }

      if (values.length >= 2) {
        seenDimNames.add(finalDimName);
        dims.push({ name: finalDimName, values });
      }
    }

    // 没有识别出维度，退回空（让上层兜底）
    if (dims.length < 1) return [];

    // 至少有一个维度，才生成变体（单维度也算，如只有颜色）
    // 但单维度且选项 < 2 时无意义，已在上面 values.length >= 2 过滤

    // 穷举组合（最多 200 个变体，避免爆炸）
    let combos = [{ name: '', attrs: [] }];
    for (const dim of dims) {
      const next = [];
      for (const c of combos) {
        for (const v of dim.values) {
          next.push({
            name: c.name ? `${c.name} / ${dim.name}:${v}` : `${dim.name}:${v}`,
            attrs: c.attrs.concat([{ name: dim.name, value: v }]),
          });
        }
      }
      combos = next;
      if (combos.length > 200) break;
    }

    // 生成 SKU（价格用主价格；库存用「有货→兜底库存」映射，
    // 天猫/淘宝 PC 页只暴露「有货/无货」状态、不公开精确库存数）
    const stockValue = detectStockFallback();
    return combos.slice(0, 200).map((c) => ({
      name: c.name,
      imageUrl: mainImage,
      sourcePrice: price || '0',
      stock: stockValue,
      attributes: c.attrs,
    }));
  }

  /**
   * 探测当前商品的库存兜底值。
   * 天猫/淘宝 PC 详情页不公开精确库存，只给「有货/无货」状态（quantityTip 节点）。
   * 有货 → 返回兜底库存（999），无货 → 返回 0。
   */
  function detectStockFallback() {
    const DETECT_STOCK = 999;
    const panel = document.querySelector('#skuOptionsArea, #SkuPanel_tbpcDetail_ssr2025, [id*="SkuPanel"], .GeneralSkuPanel');
    if (!panel) return DETECT_STOCK;
    const tips = Array.from(panel.querySelectorAll('[class*="quantityTip"], [class*="stock"], [class*="inventory"]'));
    for (const el of tips) {
      const t = (el.textContent || '').replace(/\s+/g, '').trim();
      // 明确「无货/缺货/下架」→ 0
      if (/无货|缺货|售罄|下架|sold.?out/i.test(t)) return 0;
      // 明确「有货/现货」→ 兜底库存
      if (/有货|现货|in.?stock/i.test(t)) return DETECT_STOCK;
    }
    // 未探测到状态时，默认视为有货
    return DETECT_STOCK;
  }

  /**
   * 清洗 SKU 选项值文本。
   * 尺码类选项常带建议体重（「XS 建议94斤以下」→「XS」）；
   * 颜色类选项保留完整（「洛苏粉【冰肌玉骨】」）。
   *
   * @param {string} dimName 维度名（如「颜色分类」「尺码」）。
   * @param {string} value 原始选项文本。
   * @return {string} 清洗后的选项值，空串表示应丢弃。
   */
  function cleanSkuOptionValue(dimName, value) {
    let v = value.trim();
    if (!v) return '';
    // 尺码维度：只取空格/换行前的码段（XS/S/M/L/XL/2XL/3XL/4XL/5XL）
    if (/尺码|size/i.test(dimName)) {
      const m = v.match(/^([0-9]{0,2}X{0,3}[SML]|均码|F|[0-9]{1,3})\b/i);
      if (m) return m[1].toUpperCase();
      // 无法匹配码段时，取第一个空格分隔的词
      const first = v.split(/\s+/)[0];
      return first || v;
    }
    // 颜色/其它维度：去掉「多人加购」等角标（已在调用方过滤），直接返回原值
    return v;
  }

  /**
   * 判断一个 SKU 选项值是否为「营销话术」而非真实规格。
   * 天猫卖家常把「郑重承诺丨全新整机丨加购送八年联保」这类宣传语伪装成选项，
   * 混进「颜色分类」等维度里。这类选项不是真实 SKU 维度，必须剔除。
   *
   * @param {string} value 选项文本。
   * @return {boolean} 是否应剔除（true=是宣传语，剔除）。
   */
  function isPromoOption(value) {
    if (!value) return false;
    // 命中的营销关键词（宣传语/承诺/加购/联保/全新等）。
    // 注意：不要用「送XX」类模糊匹配——「华硕品牌单主机【送人体工学椅+键鼠全套+30天试用】」
    // 这类是套餐类型的真实选项，描述套餐内含赠品，不应被过滤。
    // 宣传语「郑重承诺丨全新整机丨加购送八年联保」已被「郑重承诺/承诺/加购/联保/全新整机」覆盖。
    return /郑重承诺|承诺|加购|联保|全新整机|专票|保修|延保|赠品|促销|下单享|直降|限量|现货速发/.test(value);
  }

  /** 从全局 JSON 里递归查找描述类字段。 */
  function collectDescriptionFromObject(obj, out, depth) {
    if (!obj || depth > 6 || out.value) return;
    if (typeof obj === 'string') return;
    if (Array.isArray(obj)) {
      for (const v of obj) collectDescriptionFromObject(v, out, depth + 1);
      return;
    }
    if (typeof obj === 'object') {
      for (const k of Object.keys(obj)) {
        if (/^(desc|description|subTitle|subtitle|slogan|sellingPoint|卖点|详情)$/i.test(k) && typeof obj[k] === 'string') {
          const t = obj[k].trim();
          if (t.length > 4) {
            out.value = t;
            return;
          }
        }
        collectDescriptionFromObject(obj[k], out, depth + 1);
      }
    }
  }

  /** 提取描述：优先全局 JSON，其次 meta description，最后 <title>。 */
  function extractDescription() {
    // 1) 全局 JSON
    const initSources = [
      window.__INIT_DATA__,
      window.__INITIAL_DATA__,
      window.__NEXT_DATA__,
      window.g_config,
      window.goldlog,
    ];
    const found = { value: '' };
    for (const src of initSources) {
      if (!src) continue;
      collectDescriptionFromObject(src, found, 0);
      if (found.value) break;
    }
    if (found.value) return found.value;

    // 2) meta description
    const m = document.querySelector('meta[name="description"]');
    if (m && m.content && m.content.trim()) return m.content.trim();

    // 3) <title> 兜底
    const t = document.querySelector('title');
    return t && t.textContent ? t.textContent.trim() : '';
  }

  /** 提取天猫「参数信息」+「尺码信息」等 tab 里的结构化文字，作为详细描述补充。 */
  function extractSpecText() {
    const parts = [];
    const seen = new Set();

    // 策略：精准抓「参数信息」「尺码信息」「图文详情」三个 tab 区块，
    // 排除「用户评价」「问大家」「本店推荐」「看了又看」等无关区块。
    // 天猫结构：每个 tab 是 .tabDetailItem，内含 .tabDetailItemTitle（标题）+ 内容。
    const items = document.querySelectorAll('.tabDetailItem');
    for (const item of items) {
      // 先找该区块的标题，判断是否是要的区块
      const titleEl = item.querySelector('.tabDetailItemTitle, [class*="tabDetailItemTitle"]');
      const title = (titleEl?.textContent || '').replace(/\s+/g, ' ').trim();
      const keep = /参数信息|尺码信息|图文详情/.test(title);
      if (!keep) continue;

      const txt = (item.textContent || '').replace(/\s+/g, ' ').trim();
      // 去掉标题本身，避免重复
      const body = title ? txt.replace(title, '').trim() : txt;
      if (body.length < 4 || seen.has(body)) continue;
      seen.add(body);
      parts.push(body);
    }

    // 兜底：如果没有命中 tab 结构，退回抓 paramsInfo / sizeDesc 区块
    if (!parts.length) {
      const blocks = document.querySelectorAll('[class*="paramsInfo"], [class*="sizeDesc"]');
      for (const b of blocks) {
        const txt = (b.textContent || '').replace(/\s+/g, ' ').trim();
        if (txt.length < 8 || seen.has(txt)) continue;
        seen.add(txt);
        parts.push(txt);
      }
    }

    return parts.join('\n');
  }

  /** 提取商品详情区（详情 tab）的图文：详情富文本 HTML + 详情图 URL 列表。 */
  function extractDetail() {
    // 详情容器：天猫 descV8 系列 + 淘宝传统容器（按优先级排列）
    const containerSelectors = [
      '#imageTextInfo-content',    // 天猫 desc-root
      '.descV8-container',          // 天猫新详情
      '.descV8-richtext',
      '.desc-root',
      '#J_DivItemDesc',             // 淘宝详情
      '#description',               // 通用
      '#J_Detail',                  // 天猫旧
      '#J_DescContent',
      '.J_DivItemDesc',
      '.tb-detail',
      '.detail-content',
      '.descContent',
      '[class*="detailContent"]',
      '[class*="DetailContent"]',
      '[class*="descContent"]',
      '[class*="DescContent"]',
      '[class*="detail-content"]',
      '[id*="detail"]',
      '[id*="Detail"]',
      '[id*="desc"]',
      '[id*="Desc"]',
    ];
    let container = null;
    for (const sel of containerSelectors) {
      try {
        container = document.querySelector(sel);
      } catch (e) {
        container = null;
      }
      // 要求容器内确实有图片（详情区应是图文），否则继续找下一个
      if (container && container.querySelectorAll && container.querySelectorAll('img').length > 0) {
        break;
      }
      container = null;
    }

    if (!container) {
      return { detailHtml: '', detailImages: [] };
    }

    // 详情图：容器内所有图片 URL（去重、归一化）。
    // 天猫 richImg 懒加载属性可能是 data-src / data-ks-lazyload / data-lazyload / data-original。
    const detailImages = [];
    const seen = new Set();
    const imgs = container.querySelectorAll('img');
    for (const el of imgs) {
      const src =
        el.getAttribute('data-src') ||
        el.getAttribute('data-ks-lazyload') ||
        el.getAttribute('data-lazyload') ||
        el.getAttribute('data-original') ||
        el.getAttribute('data-echo') ||
        el.getAttribute('data-lazy') ||
        el.getAttribute('src') ||
        el.currentSrc ||
        '';
      const clean = normalizeImageUrl(src);
      if (clean && !seen.has(clean)) {
        seen.add(clean);
        detailImages.push(clean);
      }
      if (detailImages.length >= 30) break;
    }

    // 详情富文本：innerHTML 太长则截断，取纯文本作为描述补充
    let detailHtml = '';
    let detailText = '';
    try {
      detailHtml = container.innerHTML || '';
      // 取纯文本（富文本里的文字段落）
      const text = container.textContent || '';
      detailText = text.replace(/\s+/g, ' ').trim();
    } catch (e) {
      detailHtml = '';
      detailText = '';
    }

    return { detailHtml, detailText, detailImages };
  }

  /** 组装并返回结构化商品数据。 */
  function buildPayload() {
    const source = detectSource();
    const title = extractTitle();
    const imageUrls = extractImages();
    const price = extractPrice();
    const mainImage = imageUrls[0] || null;
    const skus = extractSkus(title, mainImage, price);
    const detail = extractDetail();
    const specText = extractSpecText();

    // 描述拼装：简短描述 + 参数/尺码信息 + 图文详情文字
    const baseDesc = extractDescription() || '';
    const descParts = [];
    if (baseDesc) descParts.push(baseDesc);
    if (specText) descParts.push(specText);
    if (detail.detailText && detail.detailText.length > 20) descParts.push(detail.detailText);
    const description = descParts.join('\n\n') || undefined;

    return {
      source,
      sourceUrl: window.location.href.split('#')[0],
      externalId: extractItemId() || undefined,
      title: title || `商品（${extractItemId() || '未知'}）`,
      description: description,
      imageUrls: imageUrls,
      detailImages: detail.detailImages,
      skus: skus,
    };
  }

  /** 诊断：dump 页面关键信息，用于排查采集不到图片/描述的问题。 */
  function buildDiagnostics() {
    const fullPayload = buildPayload();
    const info = {
      url: window.location.href,
      host: window.location.hostname,
      title: extractTitle(),
      // 价格（SKU 第一个的 sourcePrice，便于确认价格是否取对）
      price: extractPrice(),
      skuPrice: (fullPayload.skus && fullPayload.skus[0]) ? fullPayload.skus[0].sourcePrice : null,
      skuCount: (fullPayload.skus || []).length,
      // SKU 变体预览（前 8 个的 name + attributes）
      skuPreview: (fullPayload.skus || []).slice(0, 8).map((s) => ({
        name: s.name,
        attributes: s.attributes || [],
      })),
      // 天猫 SKU 面板变体结构（属性维度识别结果）
      skuPanelDims: (() => {
        const panel = document.querySelector('#SkuPanel_tbpcDetail_ssr2025, [id*="SkuPanel"], .GeneralSkuPanel, [class*="GeneralSkuPanel"], [class*="skuPanel"], [class*="SkuPanel"]');
        if (!panel) return [];
        const dims = [];
        for (const el of panel.querySelectorAll('[class*="sku"], [class*="Sku"], [class*="SKU"]')) {
          const cls = typeof el.className === 'string' ? el.className : '';
          const t = (el.textContent || '').replace(/\s+/g, '').trim();
          if (/(name|title|label)/i.test(cls) && t.length <= 4 && t.length >= 1 && !/[¥￥\d]/.test(t)) {
            // 该标题父容器内的选项
            const container = el.parentElement;
            const opts = [];
            if (container) {
              for (const o of container.querySelectorAll('[class*="sku"], [class*="Sku"], a, li, span, div')) {
                if (o === el) continue;
                const oc = typeof o.className === 'string' ? o.className : '';
                const ot = (o.textContent || '').replace(/\s+/g, '').trim();
                if (ot.length === 0 || ot.length > 10) continue;
                if (/[¥￥]/.test(ot)) continue;
                if (/(name|title|label)/i.test(oc)) continue;
                if (opts.length < 20 && !opts.includes(ot)) opts.push(ot);
              }
            }
            if (opts.length) dims.push({ dim: t, options: opts, titleCls: cls.slice(0, 50) });
          }
        }
        return dims;
      })(),
      // SKU 面板内部结构 dump（深度 8 层，用于精准定位颜色/尺码选项的真实类名）
      skuPanelHtml: (() => {
        const panel = document.querySelector('#SkuPanel_tbpcDetail_ssr2025, [id*="SkuPanel"], .GeneralSkuPanel, [class*="GeneralSkuPanel"], [class*="skuPanel"], [class*="SkuPanel"]');
        if (!panel) return null;
        function dump(el, depth, out) {
          if (depth > 8 || out.length >= 200) return;
          const tag = el.tagName ? el.tagName.toLowerCase() : '';
          const cls = typeof el.className === 'string' ? el.className.replace(/\s+/g, ' ').trim() : '';
          const id = el.id || '';
          const text = (el.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 40);
          // 只记录有类名/文本/图片的元素
          if (cls || id || text) {
            out.push(`${'  '.repeat(depth)}<${tag}${id ? '#' + id : ''}${cls ? '.' + cls.split(' ').join('.') : ''}> ${text}`);
          }
          for (const child of el.children) dump(child, depth + 1, out);
        }
        const out = [];
        dump(panel, 0, out);
        return out;
      })(),
      // 聚焦「颜色/尺码」选项容器的叶子结构：每个可点击选项的 tag/class/文本/disabled 状态
      skuOptions: (() => {
        const panel = document.querySelector('#SkuPanel_tbpcDetail_ssr2025, [id*="SkuPanel"], .GeneralSkuPanel, [class*="GeneralSkuPanel"], [class*="skuPanel"], [class*="SkuPanel"]');
        if (!panel) return [];
        const out = [];
        // 定位含「颜色/尺码」的选项容器（body-- 前缀或含颜色/尺码关键词）
        const containers = panel.querySelectorAll('[class*="body--"], [class*="prop"], [class*="skuItem"], [class*="sku-item"]');
        for (const c of containers) {
          const txt = (c.textContent || '').replace(/\s+/g, ' ').trim();
          if (!/颜色|尺码|规格|color|size/i.test(txt)) continue;
          // 收集该容器内所有叶子元素（无子元素或文本很短的节点）
          const leaves = [];
          function walk(el) {
            if (leaves.length >= 40) return;
            if (el.children.length === 0) {
              const t = (el.textContent || '').replace(/\s+/g, ' ').trim();
              if (t && t.length <= 30) {
                const cls = typeof el.className === 'string' ? el.className.replace(/\s+/g, ' ').trim() : '';
                const tag = el.tagName ? el.tagName.toLowerCase() : '';
                leaves.push({ tag, cls: cls.slice(0, 60), text: t, disabled: !!el.closest('[class*="disabled"], [class*="unselectable"], [class*="sold-out"], [class*="soldOut"], [class*="noStock"], [class*="no-stock"], [class*="outOfStock"], [class*="out-of-stock"], [class*="unavailable"]') });
              }
            } else {
              for (const ch of el.children) walk(ch);
            }
          }
          walk(c);
          if (leaves.length) out.push({ containerCls: (typeof c.className === 'string' ? c.className.replace(/\s+/g, ' ').trim() : '').slice(0, 60), leaves });
        }
        return out;
      })(),
      // 精确列出 #skuOptionsArea 下每个 .skuItem 的「标题 + 全部选项值」（含 disabled 状态）
      skuGroups: (() => {
        const area = document.querySelector('#skuOptionsArea');
        if (!area) return [];
        const groups = [];
        for (const g of area.querySelectorAll('.skuItem, [class*="skuItem"]')) {
          const titleEl = g.querySelector('[class*="f-els-2"]');
          const title = (titleEl?.textContent || '').replace(/\s+/g, '').trim();
          // 该 skuItem 内所有 valueItemText（选项）
          const options = [];
          for (const opt of g.querySelectorAll('[class*="valueItemText"]')) {
            const cls = typeof opt.className === 'string' ? opt.className : '';
            const t = (opt.textContent || '').replace(/\s+/g, ' ').trim();
            const disabled = !!opt.closest('[class*="disabled"], [class*="unselectable"], [class*="sold-out"], [class*="soldOut"], [class*="noStock"], [class*="out-of-stock"], [class*="unavailable"]');
            options.push({ cls: cls.slice(0, 50), text: t, disabled });
          }
          groups.push({ title, options });
        }
        return groups;
      })(),
      // 库存探测：页面里可能暴露库存数据的线索
      stockProbe: (() => {
        const probe = { quantityTip: [], stockTexts: [], scripts: [], windowStock: null };
        // 1) 「有货/无货」提示节点（quantityTip / 库存类）
        for (const el of document.querySelectorAll('[class*="quantityTip"], [class*="stock"], [class*="Stock"], [class*="inventory"], [class*="Inventory"]')) {
          const t = (el.textContent || '').replace(/\s+/g, ' ').trim();
          if (t) probe.quantityTip.push({ cls: (typeof el.className === 'string' ? el.className : '').slice(0, 60), text: t.slice(0, 50) });
        }
        // 2) 页面上含「库存」字样的可见文本（最多 20 条）
        const seen = new Set();
        for (const el of document.querySelectorAll('div, span, p')) {
          if (probe.stockTexts.length >= 20) break;
          const t = (el.textContent || '').replace(/\s+/g, ' ').trim();
          if (t && /库存|现货|有货|无货|件|库存量/i.test(t) && t.length < 40 && !seen.has(t)) {
            seen.add(t);
            probe.stockTexts.push(t);
          }
        }
        // 3) window 全局对象里含 stock/quantity 的键（兜底探测）
        try {
          const hits = [];
          for (const k of Object.keys(window)) {
            if (hits.length >= 10) break;
            if (!/^(__|g_|item|detail|sku|data|TShop)/i.test(k)) continue;
            let v;
            try { v = window[k]; } catch (e) { continue; }
            if (v && typeof v === 'object') {
              const s = JSON.stringify(v).slice(0, 200000);
              if (/stock|quantity|inventory|库存/i.test(s)) hits.push(k);
            }
          }
          probe.windowStock = hits;
        } catch (e) { probe.windowStock = ['error:' + e.message]; }
        // 4) 内嵌 <script> 里含库存数据的片段（前 3 个）
        for (const sc of document.querySelectorAll('script')) {
          if (probe.scripts.length >= 3) break;
          const txt = sc.textContent || '';
          if (!txt) continue;
          const idx = txt.search(/stock|quantity|inventory|库存/i);
          if (idx >= 0) {
            probe.scripts.push({ type: sc.type || 'text', snippet: txt.slice(Math.max(0, idx - 80), idx + 120) });
          }
        }
        return probe;
      })(),
      // 价格映射探测：天猫新版 SSR 详情页的 SKU 独立价格（skuId→price）可能藏在
      // 全局变量（__INIT_DATA__ 的 skuBase/skuCore 等）或内嵌 <script> 里。
      // 用于判断「配置一~八」各档独立价格能否静态抓到，而非只能靠点击刷新。
      priceProbe: (() => {
        const probe = { globalHits: [], scriptSnippets: [] };
        // 1) 全局变量里含 sku 价格映射的键
        try {
          for (const k of Object.keys(window)) {
            if (probe.globalHits.length >= 12) break;
            if (!/^(__INIT|__NEXT|g_config|g_|item|detail|sku|data|TShop)/i.test(k)) continue;
            let v;
            try { v = window[k]; } catch (e) { continue; }
            if (v && typeof v === 'object') {
              const s = JSON.stringify(v).slice(0, 300000);
              if (/skuMap|skuCore|skuId|priceCent|salePrice|priceRange|skuPrice/i.test(s)) {
                // 截取含价格关键词的片段
                let snippet = '';
                const mi = s.search(/skuMap|skuCore|skuId|priceCent|salePrice|priceRange|skuPrice/i);
                if (mi >= 0) snippet = s.slice(Math.max(0, mi - 60), mi + 200);
                probe.globalHits.push({ key: k, snippet });
              }
            }
          }
        } catch (e) { probe.globalHits.push({ key: 'error', snippet: e.message }); }
        // 2) 内嵌 <script> 里含 sku 价格映射的片段
        for (const sc of document.querySelectorAll('script')) {
          if (probe.scriptSnippets.length >= 5) break;
          const txt = sc.textContent || '';
          if (!txt) continue;
          const idx = txt.search(/skuMap|skuCore|priceCent|priceRange|skuPrice|skuId/i);
          if (idx >= 0) {
            probe.scriptSnippets.push({
              type: sc.type || 'text',
              snippet: txt.slice(Math.max(0, idx - 100), idx + 260),
            });
          }
        }
        return probe;
      })(),
      imageCount: extractImages().length,
      imageUrls: extractImages().slice(0, 5),
      descriptionLength: (fullPayload.description || '').length,
      descriptionPreview: (fullPayload.description || '').slice(0, 300),
      detailImageCount: fullPayload.detailImages.length,
      detailContainerFound: !!(
        document.getElementById('J_DivItemDesc') ||
        document.getElementById('description') ||
        document.getElementById('J_Detail') ||
        document.querySelector('.J_DivItemDesc')
      ),
      globalKeys: Object.keys(window)
        .filter((k) => /^(__INIT|__NEXT|g_config|g_|item|detail|TShop|__TPL)/i.test(k))
        .slice(0, 40),
      // 页面上 alicdn 图片总数（判断图片是否已渲染）
      allAlicdnImgCount: Array.from(document.querySelectorAll('img'))
        .filter((el) => /alicdn\.com|taobaocdn\.com|tbcdn\.cn/i.test(el.getAttribute('src') || el.getAttribute('data-src') || ''))
        .length,
      // 页面上所有图片的域名分布（看详情图是否在别的域名）
      imgDomainDist: (() => {
        const dist = {};
        for (const el of document.querySelectorAll('img')) {
          const src = el.getAttribute('src') || el.getAttribute('data-src') || el.getAttribute('data-ks-lazyload') || el.getAttribute('data-original') || '';
          if (!src) continue;
          try {
            const host = new URL(src.replace(/^\/\//, 'https://'), window.location.origin).hostname;
            dist[host] = (dist[host] || 0) + 1;
          } catch (e) {}
        }
        return dist;
      })(),
      // 页面上所有 iframe（详情常是跨域 iframe 加载）
      iframes: Array.from(document.querySelectorAll('iframe')).map((f) => ({
        id: f.id || '',
        cls: f.className || '',
        src: (f.getAttribute('src') || f.getAttribute('data-src') || '').slice(0, 120),
      })).slice(0, 20),
      // 页面上 id/class 含 desc/detail 的元素（前 30 个）
      descLikeElements: (() => {
        const out = [];
        for (const el of document.querySelectorAll('[id], [class]')) {
          const id = el.id || '';
          const cls = typeof el.className === 'string' ? el.className : '';
          const key = id + ' ' + cls;
          if (/desc|detail|Desc|Detail|descContent|detailContent/i.test(key)) {
            const text = (el.textContent || '').trim().replace(/\s+/g, ' ').slice(0, 60);
            const imgCount = el.querySelectorAll ? el.querySelectorAll('img').length : 0;
            out.push({ id, cls: cls.slice(0, 80), imgCount, text });
            if (out.length >= 30) break;
          }
        }
        return out;
      })(),
      // 详情容器是否存在
      descContainerIds: [
        'J_DivItemDesc',
        'description',
        'J_Detail',
        'detail',
        'J_DcTopRightWrap',
        'J_DivItemDescShowAll',
      ].filter((id) => document.getElementById(id)),
      metaDescription: (document.querySelector('meta[name="description"]')?.content || '').slice(0, 200),
    };
    return info;
  }

  // 向 popup/background 暴露提取函数
  if (typeof window !== 'undefined') {
    window.__supplybridgeCollect__ = buildPayload;
    window.__supplybridgeDiagnostics__ = buildDiagnostics;
  }
})();

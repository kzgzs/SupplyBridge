// SupplyBridge (c) 2026 www.djkz.top | 开发者: 微信 XTZDDJ / QQ 248197309 / admin@djkz.top
// background service worker：接收 popup 的采集指令，注入脚本到当前页提取数据，回传 SupplyBridge。

const DEFAULT_API_BASE = 'https://sb.djkz.top';

/** 读取用户配置的 API 地址。 */
async function getApiBase() {
  const { apiBase } = await chrome.storage.sync.get({ apiBase: DEFAULT_API_BASE });
  return (apiBase || DEFAULT_API_BASE).replace(/\/+$/, '');
}

/** 读取用户保存的登录 token。 */
async function getToken() {
  const { token } = await chrome.storage.local.get({ token: '' });
  return token || '';
}

/** 在活动标签页执行提取（先触发详情懒加载再提取）。 */
async function extractFromActiveTab() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!tab || !tab.id) throw new Error('未找到活动标签页');

  // 第一步：触发详情加载 —— 点击「图文详情」tab + 滚动详情区触发懒加载 + 等待渲染。
  await chrome.scripting.executeScript({
    target: { tabId: tab.id },
    func: async () => {
      // 点击详情 tab（天猫文案「新图文详情」「图文详情」「商品详情」等）
      const tabTexts = ['图文详情', '商品详情', '宝贝详情', '详情'];
      const candidates = Array.from(document.querySelectorAll('a, li, div, span, button, [role="tab"], [class*="tabDetailItemTitle"]'));
      for (const el of candidates) {
        const t = (el.textContent || '').trim();
        // 精确或包含匹配
        if (tabTexts.some((x) => t === x || t.includes(x)) && el.offsetParent !== null) {
          try {
            // 优先点击其可点击父级
            const clickable = el.closest('[class*="tabDetailItem"]') || el;
            clickable.click();
            break;
          } catch (e) {}
        }
      }
      // 滚动到详情容器触发懒加载
      const descContainers = [
        document.querySelector('.descV8-container'),
        document.querySelector('.desc-root'),
        document.querySelector('#imageTextInfo-content'),
        document.querySelector('.descV8-richtext'),
        document.querySelector('#J_DivItemDesc'),
      ].filter(Boolean);
      for (const c of descContainers) {
        try {
          c.scrollIntoView({ block: 'start' });
          break;
        } catch (e) {}
      }
      // 逐步滚动详情区，触发所有懒加载图
      const detailEl = descContainers[0] || document.body;
      const total = detailEl.scrollHeight || document.body.scrollHeight;
      for (let y = 0; y <= total; y += 400) {
        window.scrollTo(0, y);
        await new Promise((r) => setTimeout(r, 80));
      }
      await new Promise((r) => setTimeout(r, 1200));
      window.scrollTo(0, 0);
    },
  });

  const result = await chrome.scripting.executeScript({
    target: { tabId: tab.id },
    func: () => {
      const fn = window.__supplybridgeCollect__;
      if (typeof fn !== 'function') return { ok: false, error: '采集脚本未就绪，请刷新商品页后重试' };
      const data = fn();
      // 附带诊断信息，便于排查图片/描述采集不全
      const diag = typeof window.__supplybridgeDiagnostics__ === 'function'
        ? window.__supplybridgeDiagnostics__()
        : null;
      return { ok: true, data, diag };
    },
  });

  const r = result && result[0] && result[0].result;
  if (!r || !r.ok) throw new Error(r?.error || '提取失败');
  return r;
}

/** 回传数据到 SupplyBridge。 */
async function postToApi(payload) {
  const apiBase = await getApiBase();
  const token = await getToken();
  const url = `${apiBase.replace(/\/$/, '')}/api/v1/collection/import`;

  const res = await fetch(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: token ? `Bearer ${token}` : '',
    },
    body: JSON.stringify(payload),
  });

  const body = await res.json().catch(() => ({}));
  if (!res.ok) {
    const msg =
      (body && (body.message || body.error)) ||
      `回传失败（HTTP ${res.status}）`;
    throw new Error(msg);
  }
  return body;
}

// 监听 popup 发来的采集指令
chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (message && message.type === 'SUPPLYBRIDGE_COLLECT') {
    (async () => {
      try {
        const { data, diag } = await extractFromActiveTab();
        const result = await postToApi(data);
        sendResponse({ ok: true, data: result, payload: data, diag });
      } catch (err) {
        sendResponse({ ok: false, error: err?.message || '采集失败' });
      }
    })();
    return true; // 异步响应
  }
  return false;
});

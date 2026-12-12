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

  // 第一步：触发详情加载 —— 滚动到底部 + 尝试点击「商品详情」tab，等待渲染。
  await chrome.scripting.executeScript({
    target: { tabId: tab.id },
    func: async () => {
      // 尝试点击详情相关 tab（天猫/淘宝详情 tab 文案常见「商品详情」「图文详情」「宝贝详情」）
      const tabTexts = ['商品详情', '图文详情', '宝贝详情', '详情', '商品介绍'];
      const candidates = Array.from(document.querySelectorAll('a, li, div, span, button, [role="tab"]'));
      for (const el of candidates) {
        const t = (el.textContent || '').trim();
        if (tabTexts.some((x) => t === x) && el.offsetParent !== null) {
          try {
            el.click();
            break;
          } catch (e) {}
        }
      }
      // 滚动到底部触发懒加载
      window.scrollTo(0, document.body.scrollHeight);
      // 等详情渲染
      await new Promise((r) => setTimeout(r, 1500));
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

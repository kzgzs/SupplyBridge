// SupplyBridge (c) 2026 www.djkz.top | 开发者: 微信 XTZDDJ / QQ 248197309 / admin@djkz.top
// popup 脚本：采集按钮 + 设置读写。

const DEFAULT_API_BASE = 'https://sb.djkz.top';

const btn = document.getElementById('collectBtn');
const statusEl = document.getElementById('status');
const apiBaseInput = document.getElementById('apiBase');
const tokenInput = document.getElementById('token');

function setStatus(kind, text) {
  statusEl.className = 'status ' + kind;
  statusEl.textContent = text;
}

async function loadSettings() {
  const { apiBase } = await chrome.storage.sync.get({ apiBase: DEFAULT_API_BASE });
  const { token } = await chrome.storage.local.get({ token: '' });
  apiBaseInput.value = apiBase || DEFAULT_API_BASE;
  tokenInput.value = token || '';
}

async function saveSettings() {
  await chrome.storage.sync.set({ apiBase: apiBaseInput.value.trim() || DEFAULT_API_BASE });
  await chrome.storage.local.set({ token: tokenInput.value.trim() });
}

apiBaseInput.addEventListener('change', saveSettings);
tokenInput.addEventListener('change', saveSettings);

btn.addEventListener('click', async () => {
  await saveSettings();
  btn.disabled = true;
  setStatus('loading', '正在采集当前商品…');

  try {
    const res = await chrome.runtime.sendMessage({ type: 'SUPPLYBRIDGE_COLLECT' });
    if (!res || !res.ok) {
      setStatus('err', '采集失败：' + (res?.error || '未知错误'));
    } else {
      const n = (res.data?.skus || []).length;
      setStatus(
        'ok',
        '✅ 采集成功！商品「' + (res.data?.title || '') + '」已回传（' + n + ' 个 SKU），请到后台「商城与连接 → 采集」查看并发布。'
      );
    }
  } catch (err) {
    setStatus('err', '采集失败：' + (err?.message || '请确认已打开淘宝/天猫商品页'));
  } finally {
    btn.disabled = false;
  }
});

loadSettings();

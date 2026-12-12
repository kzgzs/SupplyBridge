// SupplyBridge (c) 2026 www.djkz.top | 开发者: 微信 XTZDDJ / QQ 248197309 / admin@djkz.top
// popup 脚本：采集按钮 + 设置读写。

const DEFAULT_API_BASE = 'https://sb.djkz.top';

const btn = document.getElementById('collectBtn');
const saveBtn = document.getElementById('saveBtn');
const statusEl = document.getElementById('status');
const apiBaseInput = document.getElementById('apiBase');
const tokenInput = document.getElementById('token');
const diagWrap = document.getElementById('diagWrap');
const diagEl = document.getElementById('diag');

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

function normalizeBase(value) {
  return (value || '').trim().replace(/\/+$/, ''); // 去掉结尾斜杠
}

async function saveSettings() {
  const apiBase = normalizeBase(apiBaseInput.value);
  const token = (tokenInput.value || '').trim();
  await chrome.storage.sync.set({ apiBase: apiBase || DEFAULT_API_BASE });
  await chrome.storage.local.set({ token });
  return { apiBase: apiBase || DEFAULT_API_BASE, token };
}

// 明确的「保存设置」按钮
saveBtn.addEventListener('click', async () => {
  const { apiBase, token } = await saveSettings();
  if (!token) {
    setStatus('err', 'Token 为空，请先粘贴后台「复制 Token」的内容再保存');
    return;
  }
  setStatus('ok', '✅ 设置已保存：' + apiBase + (token ? '（Token 已就绪）' : ''));
});

btn.addEventListener('click', async () => {
  const { apiBase, token } = await saveSettings();
  if (!token) {
    setStatus('err', '请先填写 Token 并点「保存设置」');
    return;
  }
  btn.disabled = true;
  setStatus('loading', '正在采集当前商品…');

  try {
    const res = await chrome.runtime.sendMessage({ type: 'SUPPLYBRIDGE_COLLECT' });
    if (!res || !res.ok) {
      setStatus('err', '采集失败：' + (res?.error || '未知错误'));
    } else {
      const n = (res.payload?.skus || []).length;
      const imgN = (res.payload?.imageUrls || []).length;
      const detailN = (res.payload?.detailImages || []).length;
      const descLen = (res.payload?.description || '').length;
      let msg = '✅ 采集成功！商品「' + (res.payload?.title || '') + '」已回传（' + n + ' 个 SKU）';
      // 附诊断：图片数 / 详情图数 / 描述长度
      msg += '\n主图：' + imgN + ' 张｜详情图：' + detailN + ' 张｜描述：' + descLen + ' 字';
      if (imgN === 0) {
        msg += '\n⚠️ 未抓到主图（可能页面未完全加载或风控），请刷新商品页重试';
      }
      if (detailN === 0) {
        msg += '\n⚠️ 未抓到详情图：请先把页面滚动到「商品详情」区，等详情图文加载完再点采集';
      }
      setStatus('ok', msg);

      // 展示诊断详情，便于排查
      if (res.diag) {
        diagWrap.style.display = 'block';
        diagEl.textContent = JSON.stringify(res.diag, null, 2);
      } else {
        diagWrap.style.display = 'none';
      }
    }
  } catch (err) {
    setStatus('err', '采集失败：' + (err?.message || '请确认已打开淘宝/天猫商品页'));
  } finally {
    btn.disabled = false;
  }
});

loadSettings();

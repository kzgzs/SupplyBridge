// SupplyBridge (c) 2026 www.djkz.top | 开发者: 微信 XTZDDJ / QQ 248197309 / admin@djkz.top
import { ref } from 'vue';

export interface ThemeMeta {
  id: string;
  name: string;
  desc: string;
  dark: boolean;
}

/** 风格清单：三套取自 VoltAgent/awesome-design-md 的 DESIGN.md 令牌 + 经典蓝兼容风格 */
export const THEMES: ThemeMeta[] = [
  { id: 'vercel', name: 'Vercel 黑白', desc: '近白画布、墨黑主色、发丝线与大留白', dark: false },
  { id: 'claude', name: 'Claude 暖纸', desc: '奶油纸面、珊瑚主色、衬线大标题', dark: false },
  { id: 'voltagent', name: 'VoltAgent 暗夜', desc: '近黑画布、电光绿、终端质感', dark: true },
  { id: 'classic', name: '经典蓝', desc: '深蓝侧栏的传统后台风格', dark: false },
];

const STORAGE_KEY = 'sb-theme';
const current = ref<string>(localStorage.getItem(STORAGE_KEY) || 'vercel');

export function applyTheme(id: string) {
  const meta = THEMES.find((t) => t.id === id) ?? THEMES[0];
  current.value = meta.id;
  document.documentElement.dataset.theme = meta.id;
  document.documentElement.classList.toggle('dark', meta.dark);
  localStorage.setItem(STORAGE_KEY, meta.id);
}

/** 应用启动时调用一次，恢复用户上次选择的风格 */
export function initTheme() {
  applyTheme(current.value);
}

export function useTheme() {
  return { current, themes: THEMES, setTheme: applyTheme };
}
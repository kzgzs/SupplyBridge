// SupplyBridge (c) 2026 www.djkz.top | 开发者: 微信 XTZDDJ / QQ 248197309 / admin@djkz.top
import { defineStore } from 'pinia';
import { http } from '../api/http';

export interface PublicSettings {
  registrationEnabled: boolean;
  seoTitle: string | null;
  seoKeywords: string | null;
  seoDescription: string | null;
}

function setMeta(name: string, content: string | null) {
  if (!content) return;
  let el = document.querySelector<HTMLMetaElement>(`meta[name="${name}"]`);
  if (!el) {
    el = document.createElement('meta');
    el.name = name;
    document.head.appendChild(el);
  }
  el.content = content;
}

/** 公开平台设置（注册开关 + SEO），全站只拉一次；SEO meta 运行时注入。 */
export const usePlatformStore = defineStore('platform', {
  state: () => ({
    settings: null as PublicSettings | null,
    loading: null as Promise<PublicSettings> | null,
  }),
  actions: {
    async load(): Promise<PublicSettings> {
      if (this.settings) return this.settings;
      if (!this.loading) {
        this.loading = http
          .get('/platform/public-settings')
          .then(({ data }) => {
            this.settings = data as PublicSettings;
            this.applySeo();
            return this.settings;
          })
          .finally(() => {
            this.loading = null;
          });
      }
      return this.loading;
    },
    applySeo() {
      const s = this.settings;
      if (!s) return;
      if (s.seoTitle) document.title = s.seoTitle;
      setMeta('keywords', s.seoKeywords);
      setMeta('description', s.seoDescription);
    },
  },
});
// SupplyBridge (c) 2026 www.djkz.top | 开发者: 微信 XTZDDJ / QQ 248197309 / admin@djkz.top
import { computed, ref } from 'vue';
import { http } from '../api/http';

export interface LegalPage {
  slug: string;
  title: string;
}
export type LegalPages = {
  PRIVACY_POLICY: LegalPage | null;
  USER_AGREEMENT: LegalPage | null;
};

const EMPTY: LegalPages = { PRIVACY_POLICY: null, USER_AGREEMENT: null };
// 模块级缓存：注册页、付款页共用同一份公开站点数据，整站只拉一次
const legalPages = ref<LegalPages>({ ...EMPTY });
let loading: Promise<LegalPages> | null = null;

/** 法务专用页（隐私政策/用户协议）：超管发布对应类型页面后，注册与付款表单自动出现必勾项。 */
export function useLegalPages() {
  if (!loading) {
    loading = http
      .get('/public/site')
      .then(({ data }) => {
        const src = (data as { legalPages?: Partial<LegalPages> }).legalPages;
        legalPages.value = {
          PRIVACY_POLICY: src?.PRIVACY_POLICY ?? null,
          USER_AGREEMENT: src?.USER_AGREEMENT ?? null,
        };
        return legalPages.value;
      })
      .catch(() => {
        legalPages.value = { ...EMPTY };
        return legalPages.value;
      })
      .finally(() => {
        loading = null;
      });
  }
  const hasLegal = computed(() => Boolean(legalPages.value.PRIVACY_POLICY || legalPages.value.USER_AGREEMENT));
  return { legalPages, hasLegal, ready: loading };
}

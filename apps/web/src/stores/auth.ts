// SupplyBridge (c) 2026 www.djkz.top | 开发者: 微信 XTZDDJ / QQ 248197309 / admin@djkz.top
import { defineStore } from 'pinia';
import { http, setAccessToken } from '../api/http';

interface Membership {
  id: string;
  tenantId: string;
  tenantName: string;
  tenantStatus: string;
  role: string;
  supplierId: string | null;
  supplierName: string | null;
}

interface AuthState {
  accessToken: string;
  refreshToken: string;
  user: { id: string; email: string; name: string | null; memberships: Membership[] } | null;
  activeTenantId: string;
}

export const useAuthStore = defineStore('auth', {
  state: (): AuthState => ({
    accessToken: localStorage.getItem('accessToken') ?? '',
    refreshToken: localStorage.getItem('refreshToken') ?? '',
    user: null,
    activeTenantId: localStorage.getItem('activeTenantId') ?? '',
  }),
  getters: {
    isLoggedIn: (state) => Boolean(state.accessToken),
    activeMembership(state): Membership | null {
      return state.user?.memberships.find((m) => m.tenantId === state.activeTenantId) ?? null;
    },
  },
  actions: {
    persist() {
      localStorage.setItem('accessToken', this.accessToken);
      localStorage.setItem('refreshToken', this.refreshToken);
      localStorage.setItem('activeTenantId', this.activeTenantId);
      setAccessToken(this.accessToken || null);
    },
    async login(email: string, password: string, captcha?: { captchaId: string; captchaCode: string }) {
      const { data } = await http.post('/auth/login', { email, password, ...captcha });
      this.accessToken = data.accessToken;
      this.refreshToken = data.refreshToken;
      this.activeTenantId = data.user.activeMembership.tenantId;
      this.persist();
      await this.fetchMe();
    },
    async register(email: string, password: string, tenantName: string) {
      const { data } = await http.post('/auth/register', { email, password, tenantName });
      this.accessToken = data.accessToken;
      this.refreshToken = data.refreshToken;
      this.activeTenantId = data.user.activeMembership.tenantId;
      this.persist();
      await this.fetchMe();
    },
    async fetchMe() {
      this.persist();
      const { data } = await http.get('/auth/me');
      this.user = data;
      if (!this.activeTenantId || !data.memberships.some((m: Membership) => m.tenantId === this.activeTenantId)) {
        this.activeTenantId = data.memberships[0]?.tenantId ?? '';
        this.persist();
      }
    },
    async switchTenant(tenantId: string) {
      const { data } = await http.post('/auth/switch-tenant', { tenantId });
      this.accessToken = data.accessToken;
      this.refreshToken = data.refreshToken;
      this.activeTenantId = tenantId;
      this.persist();
    },
    async logout() {
      try {
        await http.post('/auth/logout', { refreshToken: this.refreshToken });
      } finally {
        this.accessToken = '';
        this.refreshToken = '';
        this.user = null;
        this.activeTenantId = '';
        this.persist();
      }
    },
  },
});

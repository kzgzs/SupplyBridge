// SupplyBridge (c) 2026 www.djkz.top | 开发者: 微信 XTZDDJ / QQ 248197309 / admin@djkz.top
import axios from 'axios';
import type { AxiosError, InternalAxiosRequestConfig } from 'axios';

const baseURL = import.meta.env.VITE_API_BASE_URL ?? '/api/v1';

export const http = axios.create({
  baseURL,
  timeout: 10000,
});

export function setAccessToken(token: string | null): void {
  if (token) http.defaults.headers.common.Authorization = `Bearer ${token}`;
  else delete http.defaults.headers.common.Authorization;
}

// 启动即带上本地令牌，避免首个请求裸奔
setAccessToken(localStorage.getItem('accessToken'));

type RetriableConfig = InternalAxiosRequestConfig & { _retried?: boolean };

let refreshing: Promise<string> | null = null;

async function refreshAccessToken(): Promise<string> {
  const refreshToken = localStorage.getItem('refreshToken');
  if (!refreshToken) throw new Error('no refresh token');
  // 用裸 axios，避免走本实例拦截器造成递归
  const { data } = await axios.post(`${baseURL}/auth/refresh`, { refreshToken }, { timeout: 10000 });
  const { useAuthStore } = await import('../stores/auth');
  const auth = useAuthStore();
  auth.accessToken = data.accessToken;
  auth.refreshToken = data.refreshToken;
  auth.persist();
  return data.accessToken as string;
}

async function clearSessionAndGoLogin(): Promise<void> {
  const { useAuthStore } = await import('../stores/auth');
  const auth = useAuthStore();
  auth.accessToken = '';
  auth.refreshToken = '';
  auth.user = null;
  auth.persist();
  if (!window.location.pathname.startsWith('/login')) {
    const redirect = encodeURIComponent(window.location.pathname + window.location.search);
    window.location.assign(`/login?redirect=${redirect}`);
  }
}

http.interceptors.response.use(undefined, async (error: AxiosError) => {
  // 把后端返回的中文提示透传给用户，不再显示 "Request failed with status code 400"
  const data = error.response?.data as { message?: string | string[]; error?: string } | undefined;
  if (data?.message) {
    error.message = Array.isArray(data.message) ? data.message.join('；') : String(data.message);
  }
  const config = error.config as RetriableConfig | undefined;
  const url = config?.url ?? '';
  const isAuthEndpoint = /\/auth\/(login|register|refresh|captcha)/.test(url);
  if (error.response?.status === 401 && config && !isAuthEndpoint) {
    // 访问令牌过期：先尝试用刷新令牌换新令牌并重放原请求（并发请求共享同一次刷新）
    if (!config._retried && localStorage.getItem('refreshToken')) {
      config._retried = true;
      try {
        refreshing = refreshing ?? refreshAccessToken().finally(() => { refreshing = null; });
        const token = await refreshing;
        config.headers.Authorization = `Bearer ${token}`;
        return http(config);
      } catch {
        // 刷新也失败（会话过期/被吊销）→ 清凭据回登录页
        await clearSessionAndGoLogin();
        return Promise.reject(error);
      }
    }
    // 无刷新令牌或重试后仍 401 → 回登录页，绝不悬在白屏
    await clearSessionAndGoLogin();
  }
  return Promise.reject(error);
});
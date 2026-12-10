// SupplyBridge (c) 2026 www.djkz.top | 开发者: 微信 XTZDDJ / QQ 248197309 / admin@djkz.top
import { beforeEach, describe, expect, it, vi } from 'vitest';
import axios, { AxiosError, type AxiosAdapter, type AxiosResponse } from 'axios';
import { createPinia, setActivePinia } from 'pinia';

const h = vi.hoisted(() => {
  const store = new Map<string, string>();
  const localStorageStub = {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => void store.set(k, String(v)),
    removeItem: (k: string) => void store.delete(k),
    clear: () => store.clear(),
  };
  const assign = vi.fn();
  (globalThis as Record<string, unknown>).localStorage = localStorageStub;
  (globalThis as Record<string, unknown>).window = {
    location: { pathname: '/orders', search: '', assign },
  };
  return { store, assign };
});

import { http } from './http';
import { useAuthStore } from '../stores/auth';

type Handler = (url: string, auth: string | undefined, body: unknown) => { status: number; data: unknown };

function installAdapter(handler: Handler): void {
  const adapter: AxiosAdapter = async (config) => {
    const url = config.url ?? '';
    const auth = (config.headers?.Authorization as string | undefined) ?? undefined;
    const body = typeof config.data === 'string' ? JSON.parse(config.data) : config.data;
    const { status, data } = handler(url, auth, body);
    const response: AxiosResponse = { data, status, statusText: String(status), headers: {}, config };
    // 模拟真实 adapter 的 settle 行为：非 2xx 以 AxiosError 拒绝
    if (status < 200 || status >= 300) {
      throw new AxiosError(`Request failed with status code ${status}`, AxiosError.ERR_BAD_REQUEST, config, null, response);
    }
    return response;
  };
  http.defaults.adapter = adapter;
  axios.defaults.adapter = adapter;
}

describe('http 401 自动刷新（白屏回归）', () => {
  beforeEach(() => {
    h.store.clear();
    h.assign.mockClear();
    setActivePinia(createPinia());
    delete http.defaults.headers.common.Authorization;
  });

  it('访问令牌过期 → 自动刷新并重放原请求，用户无感', async () => {
    h.store.set('accessToken', 'old-token');
    h.store.set('refreshToken', 'r1');
    const calls: string[] = [];
    installAdapter((url, auth, body) => {
      calls.push(url);
      if (url.endsWith('/auth/refresh')) {
        expect((body as { refreshToken: string }).refreshToken).toBe('r1');
        return { status: 200, data: { accessToken: 'new-token', refreshToken: 'r2', expiresIn: 900 } };
      }
      if (url.endsWith('/auth/me')) {
        if (auth === 'Bearer new-token') {
          return { status: 200, data: { id: 'u1', email: 'a@b.c', name: null, memberships: [] } };
        }
        return { status: 401, data: { message: 'Unauthorized' } };
      }
      return { status: 404, data: {} };
    });

    const auth = useAuthStore();
    const { data } = await http.get('/auth/me');
    expect(data.id).toBe('u1');
    expect(calls.filter((u) => u.endsWith('/auth/refresh'))).toHaveLength(1);
    expect(calls.filter((u) => u.endsWith('/auth/me'))).toHaveLength(2);
    expect(h.store.get('accessToken')).toBe('new-token');
    expect(h.store.get('refreshToken')).toBe('r2');
    expect(auth.accessToken).toBe('new-token');
    expect(h.assign).not.toHaveBeenCalled();
  });

  it('刷新会话也失效 → 清凭据并跳登录页，绝不白屏', async () => {
    h.store.set('accessToken', 'old-token');
    h.store.set('refreshToken', 'dead-refresh');
    installAdapter((url) => {
      if (url.endsWith('/auth/refresh')) return { status: 401, data: { message: '刷新会话不存在或已退出' } };
      return { status: 401, data: { message: 'Unauthorized' } };
    });

    const auth = useAuthStore();
    await expect(http.get('/auth/me')).rejects.toMatchObject({ response: { status: 401 } });
    expect(h.store.get('accessToken')).toBe('');
    expect(h.store.get('refreshToken')).toBe('');
    expect(auth.user).toBeNull();
    expect(h.assign).toHaveBeenCalledTimes(1);
    expect(h.assign.mock.calls[0][0]).toContain('/login?redirect=');
  });

  it('并发多个 401 只触发一次刷新（单飞）', async () => {
    h.store.set('accessToken', 'old-token');
    h.store.set('refreshToken', 'r1');
    let refreshCount = 0;
    installAdapter((url, auth) => {
      if (url.endsWith('/auth/refresh')) {
        refreshCount += 1;
        return { status: 200, data: { accessToken: 'new-token', refreshToken: 'r2', expiresIn: 900 } };
      }
      if (auth === 'Bearer new-token') return { status: 200, data: { ok: true } };
      return { status: 401, data: {} };
    });

    useAuthStore();
    const results = await Promise.all([http.get('/reports/summary'), http.get('/billing/plans'), http.get('/auth/me')]);
    expect(results.every((r) => r.status === 200)).toBe(true);
    expect(refreshCount).toBe(1);
  });
});

describe('后端错误提示透传（创建租户400回归）', () => {
  beforeEach(() => {
    h.store.clear();
    h.assign.mockClear();
    setActivePinia(createPinia());
    delete http.defaults.headers.common.Authorization;
  });

  it('400 中文提示替换 axios 原始报错', async () => {
    installAdapter(() => ({ status: 400, data: { message: '该邮箱已存在用户，不能重复开户' } }));
    await expect(http.post('/platform/tenants', {})).rejects.toMatchObject({
      message: '该邮箱已存在用户，不能重复开户',
    });
    expect(h.assign).not.toHaveBeenCalled();
  });

  it('校验错误数组用分号拼接', async () => {
    installAdapter(() => ({ status: 400, data: { message: ['租户名称至少 2 个字', '密码至少 10 位'] } }));
    await expect(http.post('/platform/tenants', {})).rejects.toMatchObject({
      message: '租户名称至少 2 个字；密码至少 10 位',
    });
  });

  it('无 message 时保留原始报错，不影响 401 刷新逻辑', async () => {
    installAdapter(() => ({ status: 500, data: {} }));
    await expect(http.get('/reports/summary')).rejects.toMatchObject({
      message: 'Request failed with status code 500',
    });
  });
});
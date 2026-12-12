// SupplyBridge (c) 2026 www.djkz.top | 开发者: 微信 XTZDDJ / QQ 248197309 / admin@djkz.top
import { http } from './http';

export interface CollectedSku {
  id: string;
  name: string;
  imageUrl: string | null;
  sourcePrice: string;
  retailPrice: string;
  stock: number;
}

export interface CollectedProduct {
  id: string;
  source: 'TAOBAO' | 'TMALL';
  sourceUrl: string;
  externalId: string | null;
  title: string;
  description: string | null;
  imageUrls: string[];
  status: 'PENDING' | 'PARSING' | 'READY' | 'PUBLISHED' | 'FAILED';
  error: string | null;
  createdAt: string;
  updatedAt: string;
  skus: CollectedSku[];
}

export const collectionApi = {
  collect: (url: string) => http.post('/collection/collect', { url }).then((r) => r.data as CollectedProduct),
  list: () => http.get('/collection').then((r) => r.data as CollectedProduct[]),
  get: (id: string) => http.get(`/collection/${id}`).then((r) => r.data as CollectedProduct),
  updateRetailPrice: (skuId: string, retailPrice: number) =>
    http.patch(`/collection/skus/${skuId}/retail-price`, { retailPrice }).then((r) => r.data as CollectedProduct),
  publish: (id: string, storeId: string) =>
    // 发布需等待 WP 端侧载多张图片，超时单独放宽到 180s（默认 10s 会误报超时）
    http.post(`/collection/${id}/publish`, { storeId }, { timeout: 180000 }).then((r) => r.data as { published: boolean }),
  remove: (id: string) => http.delete(`/collection/${id}`).then((r) => r.data),
};

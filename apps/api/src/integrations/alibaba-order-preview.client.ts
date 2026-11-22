// SupplyBridge (c) 2026 www.djkz.top | 开发者: 微信 XTZDDJ / QQ 248197309 / admin@djkz.top
import { Injectable } from '@nestjs/common';
import type { RemoteOrderPreviewRequest, RemoteOrderPreviewResult } from '../connectors/connector-sdk';
import type { AlibabaOrderPreviewClient } from './alibaba-order-preview.types';

@Injectable()
export class Alibaba1688OrderPreviewClient implements AlibabaOrderPreviewClient {
  readonly source = 'OFFICIAL_1688';

  async previewOrder(): Promise<RemoteOrderPreviewResult> {
    throw new Error('真实 alibaba.createOrder.preview 的字段、权限和响应尚未完成验证');
  }
}

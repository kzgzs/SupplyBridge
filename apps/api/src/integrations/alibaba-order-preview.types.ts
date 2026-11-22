// SupplyBridge (c) 2026 www.djkz.top | 开发者: 微信 XTZDDJ / QQ 248197309 / admin@djkz.top
import type {
  RemoteOrderPreviewRequest,
  RemoteOrderPreviewResult,
  RemotePreviewErrorCode,
} from '../connectors/connector-sdk';

export interface AlibabaOrderPreviewClient {
  readonly source: string;
  previewOrder(request: RemoteOrderPreviewRequest): Promise<RemoteOrderPreviewResult>;
}

export type AlibabaPreviewFailureCode = RemotePreviewErrorCode;

// SupplyBridge (c) 2026 www.djkz.top | 开发者: 微信 XTZDDJ / QQ 248197309 / admin@djkz.top
export {
  type CapabilityStatus,
  type ConnectorErrorCode,
  type CapabilityDescriptor,
  type ConnectorOperationResult,
  type RemoteInventory,
  type RemoteProduct,
  type RemoteProductPrice,
  type CatalogConnectorCapabilities,
  type CatalogConnector,
  ConnectorError,
  toConnectorError,
  toOperationResult,
  executeConnectorOperation,
} from './connector-sdk';
import { ConnectorError } from './connector-sdk';

/**
 * @deprecated 请直接使用 ConnectorError。保留是为了兼容现有库存 outbox 对 retryable 的处理。
 */
export class CatalogConnectorError extends ConnectorError {
  constructor(
    message: string,
    retryable = true,
  ) {
    super(message, retryable ? 'SYSTEM_ERROR' : 'UNKNOWN', retryable);
    this.name = 'CatalogConnectorError';
  }
}

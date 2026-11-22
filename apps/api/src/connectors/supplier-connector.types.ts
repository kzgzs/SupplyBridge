// SupplyBridge (c) 2026 www.djkz.top | 开发者: 微信 XTZDDJ / QQ 248197309 / admin@djkz.top
export {
  type ConnectorErrorCode,
  type CapabilityDescriptor,
  type ConnectorOperationResult,
  type CreateSupplierOrderInput,
  type SupplierOrderRecord,
  type ShipmentRecord,
  type SupplierConnectorCapabilities,
  type SupplierConnector,
  ConnectorError,
  toConnectorError,
  toOperationResult,
  executeConnectorOperation,
} from './connector-sdk';
import { ConnectorError } from './connector-sdk';

/**
 * @deprecated 请直接使用 ConnectorError.timeout()。保留是为了兼容现有 outbox 处理器。
 */
export class SupplierTimeoutError extends ConnectorError {
  constructor() {
    super('供应商系统响应超时', 'TIMEOUT', true);
    this.name = 'SupplierTimeoutError';
  }
}

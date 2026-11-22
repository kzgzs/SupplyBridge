// SupplyBridge (c) 2026 www.djkz.top | 开发者: 微信 XTZDDJ / QQ 248197309 / admin@djkz.top
// REBUILT (Route B) — 依据 connectors/connector-sdk.ts（镜像原件）。原文件事故清零。连接器 SDK 契约单元测试。
import { describe, expect, it } from 'vitest';
import {
  ConnectorError, isAmbiguousConnectorCode, toConnectorError, toOperationResult, executeConnectorOperation,
} from '../src/connectors/connector-sdk';

describe('连接器 SDK 契约', () => {
  it('工厂方法错误码与可重试性正确', () => {
    expect(ConnectorError.timeout()).toMatchObject({ code: 'TIMEOUT', retryable: true });
    expect(ConnectorError.rateLimited()).toMatchObject({ code: 'RATE_LIMITED', retryable: true });
    expect(ConnectorError.unauthorized()).toMatchObject({ code: 'UNAUTHORIZED', retryable: false });
    expect(ConnectorError.unsupported()).toMatchObject({ code: 'UNSUPPORTED', retryable: false });
    expect(ConnectorError.requiresManual()).toMatchObject({ code: 'REQUIRES_MANUAL', retryable: false });
    expect(ConnectorError.network()).toMatchObject({ code: 'NETWORK_ERROR', retryable: true });
    expect(ConnectorError.invalidRequest()).toMatchObject({ code: 'INVALID_REQUEST', retryable: false });
  });

  it('模糊错误码集合判定', () => {
    for (const c of ['TIMEOUT', 'RATE_LIMITED', 'NETWORK_ERROR', 'SYSTEM_ERROR', 'UNKNOWN', 'TEMPORARILY_NOT_FOUND'] as const) {
      expect(isAmbiguousConnectorCode(c)).toBe(true);
    }
    for (const c of ['UNAUTHORIZED', 'UNSUPPORTED', 'INVALID_REQUEST', 'NOT_FOUND', 'CANCEL_REJECTED'] as const) {
      expect(isAmbiguousConnectorCode(c)).toBe(false);
    }
  });

  it('toConnectorError 归一化未知错误为 UNKNOWN 不可重试', () => {
    expect(toConnectorError(new Error('boom'))).toMatchObject({ code: 'UNKNOWN', retryable: false });
    expect(toConnectorError('str')).toMatchObject({ code: 'UNKNOWN' });
    const ce = ConnectorError.timeout();
    expect(toConnectorError(ce)).toBe(ce);
  });

  it('toOperationResult 区分 unsupported/requires_manual/failed', () => {
    expect(toOperationResult(ConnectorError.unsupported())).toMatchObject({ status: 'unsupported', retryable: false });
    expect(toOperationResult(ConnectorError.requiresManual())).toMatchObject({ status: 'requires_manual', retryable: false });
    expect(toOperationResult(ConnectorError.timeout())).toMatchObject({ status: 'failed', retryable: true });
  });

  it('executeConnectorOperation 成功包装 supported', async () => {
    const r = await executeConnectorOperation(async () => 42);
    expect(r).toEqual({ status: 'supported', data: 42 });
  });

  it('executeConnectorOperation 捕获异常归一化', async () => {
    const r = await executeConnectorOperation(async () => { throw ConnectorError.unsupported(); });
    expect(r).toMatchObject({ status: 'unsupported', code: 'UNSUPPORTED' });
    const r2 = await executeConnectorOperation(async () => { throw new Error('x'); });
    expect(r2).toMatchObject({ status: 'failed', code: 'UNKNOWN' });
  });
});

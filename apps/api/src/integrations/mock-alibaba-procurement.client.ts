// SupplyBridge (c) 2026 www.djkz.top | 开发者: 微信 XTZDDJ / QQ 248197309 / admin@djkz.top
import { Injectable } from '@nestjs/common';
import type { AlibabaPurchaseVerificationResult } from './alibaba-procurement.types';
import type {
  AlibabaProcurementClient,
  AlibabaPurchaseCreateRequest,
  AlibabaPurchaseCreateResult,
} from './alibaba-procurement.types';

type Failure =
  | { type: 'REJECT'; message: string }
  | { type: 'TIMEOUT'; message: string; messagePersisted?: boolean }
  | { type: 'NETWORK'; message: string };

interface RemoteOrder {
  orderId: string;
  status: 'RECEIVED';
  paymentStatus: 'UNPAID';
  createdAt: string;
}

@Injectable()
export class MockAlibaba1688ProcurementClient implements AlibabaProcurementClient {
  readonly source = 'MOCK_1688';
  private readonly orders = new Map<string, RemoteOrder>();
  private readonly failures = new Map<string, Failure>();
  private readonly verificationOverrides = new Map<string, AlibabaPurchaseVerificationResult['status']>();

  seedExistingOrder(outOrderId: string, order?: Partial<RemoteOrder>): void {
    this.orders.set(outOrderId, {
      orderId: `mock-order-${outOrderId}`,
      status: 'RECEIVED',
      paymentStatus: 'UNPAID',
      createdAt: new Date().toISOString(),
      ...order,
    });
  }

  armReject(outOrderId: string, message = 'MOCK 供应商明确拒绝建单'): void {
    this.failures.set(outOrderId, { type: 'REJECT', message });
  }

  armTimeout(outOrderId: string, message = 'MOCK 1688 建单超时'): void {
    this.failures.set(outOrderId, { type: 'TIMEOUT', message });
  }

  armNetwork(outOrderId: string, message = 'MOCK 1688 网络错误'): void {
    this.failures.set(outOrderId, { type: 'NETWORK', message });
  }

  armTimeoutAfterRemoteCreate(outOrderId: string, message = 'MOCK 本地保存前中断'): void {
    this.failures.set(outOrderId, { type: 'TIMEOUT', message, messagePersisted: true });
  }

  armVerification(outOrderId: string, status: AlibabaPurchaseVerificationResult['status'], message?: string): void {
    this.verificationOverrides.set(outOrderId, status);
    if (status === 'FOUND') this.seedExistingOrder(outOrderId);
  }

  async createOrder(request: AlibabaPurchaseCreateRequest): Promise<AlibabaPurchaseCreateResult> {
    const failure = this.failures.get(request.outOrderId);
    if (failure?.type === 'REJECT') throw new Error(failure.message);
    if (failure?.type === 'TIMEOUT' && !failure.messagePersisted) {
      this.failures.delete(request.outOrderId);
      throw new Error(failure.message);
    }

    const existing = this.orders.get(request.outOrderId);
    const now = new Date().toISOString();
    const order: RemoteOrder = existing ?? {
      orderId: `mock-order-${request.outOrderId}`,
      status: 'RECEIVED',
      paymentStatus: 'UNPAID',
      createdAt: now,
    };
    this.orders.set(request.outOrderId, order);
    if (failure?.type === 'TIMEOUT' && failure.messagePersisted) throw new Error(failure.message);
    return {
      outOrderId: request.outOrderId,
      orderId: order.orderId,
      status: 'RECEIVED',
      paymentStatus: 'UNPAID',
      source: this.source,
      createdAt: order.createdAt,
      raw: { mock: true, requestId: request.outOrderId },
    };
  }

  async findOrderByOutOrderId(input: { outOrderId: string }): Promise<AlibabaPurchaseVerificationResult> {
    const forced = this.verificationOverrides.get(input.outOrderId);
    if (forced && forced !== 'FOUND') {
      return {
        outOrderId: input.outOrderId,
        status: forced,
        source: this.source,
        checkedAt: new Date().toISOString(),
        message: 'mock',
      };
    }

    const order = this.orders.get(input.outOrderId);
    if (!order) {
      return { outOrderId: input.outOrderId, status: 'NOT_FOUND', source: this.source, checkedAt: new Date().toISOString() };
    }
    return {
      outOrderId: input.outOrderId,
      status: 'FOUND',
      orderId: order.orderId,
      externalStatus: order.status,
      paymentStatus: order.paymentStatus,
      source: this.source,
      checkedAt: new Date().toISOString(),
      raw: { mock: true },
    };
  }
}

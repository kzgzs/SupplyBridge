// SupplyBridge (c) 2026 www.djkz.top | 开发者: 微信 XTZDDJ / QQ 248197309 / admin@djkz.top
import { Injectable } from '@nestjs/common';
import type { AlibabaProcurementClient } from './alibaba-procurement.types';

@Injectable()
export class Alibaba1688ProcurementClient implements AlibabaProcurementClient {
  readonly source = 'OFFICIAL_1688';

  async createOrder(): Promise<never> {
    throw new Error('真实 1688 fastCreateOrder 的字段、签名、权限和建单响应尚未完成验证');
  }

  async findOrderByOutOrderId(): Promise<never> {
    throw new Error('真实 1688 买家订单按 outOrderId 查询能力尚未完成验证');
  }
}

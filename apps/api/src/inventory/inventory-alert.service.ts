// SupplyBridge (c) 2026 www.djkz.top | 开发者: 微信 XTZDDJ / QQ 248197309 / admin@djkz.top
import { Injectable } from '@nestjs/common';
import { InventoryIssueSeverity, Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';

type Client = PrismaService | Prisma.TransactionClient;

export interface AlertInput {
  tenantId: string;
  type: string;
  severity: InventoryIssueSeverity;
  targetType: 'purchase_order' | 'inventory_issue' | 'supplier_product';
  targetId: string;
  title: string;
  message: string;
}

@Injectable()
export class InventoryAlertService {
  constructor(private readonly prisma: PrismaService) {}

  async raise(input: AlertInput, client: Client = this.prisma): Promise<boolean> {
    const fingerprint = `${input.tenantId}:${input.type}:${input.targetType}:${input.targetId}`;
    const existing = await client.inventoryAlert.findUnique({
      where: { tenantId_fingerprint: { tenantId: input.tenantId, fingerprint } },
    });
    if (existing) {
      if (existing.status === 'OPEN') return false;
      await client.inventoryAlert.update({
        where: { id: existing.id },
        data: { status: 'OPEN', lastSeenAt: new Date(), resolvedAt: null, message: input.message },
      });
      return true;
    }
    await client.inventoryAlert.create({ data: { ...input, fingerprint } });
    return true;
  }

  async resolve(input: Pick<AlertInput, 'tenantId' | 'type' | 'targetType' | 'targetId'>, client: Client = this.prisma): Promise<void> {
    const fingerprint = `${input.tenantId}:${input.type}:${input.targetType}:${input.targetId}`;
    await client.inventoryAlert.updateMany({
      where: { tenantId: input.tenantId, fingerprint, status: 'OPEN' },
      data: { status: 'RESOLVED', resolvedAt: new Date() },
    });
  }

  list(tenantId: string) {
    return this.prisma.inventoryAlert.findMany({
      where: { tenantId },
      orderBy: [{ status: 'asc' }, { lastSeenAt: 'desc' }],
    });
  }
}

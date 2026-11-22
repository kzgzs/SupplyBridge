// SupplyBridge (c) 2026 www.djkz.top | 开发者: 微信 XTZDDJ / QQ 248197309 / admin@djkz.top
import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { InventoryMaintenanceService } from './inventory-maintenance.service';
import { ShipmentEvidenceService } from './shipment-evidence.service';

@Injectable()
export class InventoryMaintenanceScheduler implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(InventoryMaintenanceScheduler.name);
  private timer?: NodeJS.Timeout;
  private running = false;

  constructor(
    private readonly maintenance: InventoryMaintenanceService,
    private readonly shipmentEvidence: ShipmentEvidenceService,
  ) {}

  async runOnce(): Promise<void> {
    if (this.running) return;
    this.running = true;
    try {
      await this.maintenance.scanExpirations();
      await this.maintenance.reconcile();
      await this.shipmentEvidence.scanAll();
    } catch (error) {
      this.logger.warn(error instanceof Error ? error.message : String(error));
    } finally {
      this.running = false;
    }
  }

  onModuleInit(): void {
    if (process.env.INVENTORY_MAINTENANCE_ENABLED === 'false') return;
    this.timer = setInterval(() => {
      this.runOnce().catch((e) => this.logger.warn(e instanceof Error ? e.message : String(e)));
    }, InventoryMaintenanceService.scanIntervalMs());
    this.timer.unref?.();
  }

  onModuleDestroy(): void {
    clearInterval(this.timer);
  }
}

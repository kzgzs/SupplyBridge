// SupplyBridge (c) 2026 www.djkz.top | 开发者: 微信 XTZDDJ / QQ 248197309 / admin@djkz.top
import { Module } from '@nestjs/common';
import { InventoryController } from './inventory.controller';
import { InventoryAlertService } from './inventory-alert.service';
import { InventoryMaintenanceScheduler } from './inventory-maintenance.scheduler';
import { InventoryMaintenanceService } from './inventory-maintenance.service';
import { InventoryIssueService } from './inventory-issue.service';
import { InventoryReservationService } from './inventory-reservation.service';
import { InventoryService } from './inventory.service';
import { ShipmentEvidenceService } from './shipment-evidence.service';

@Module({
  controllers: [InventoryController],
  providers: [
    InventoryService,
    InventoryReservationService,
    InventoryMaintenanceService,
    InventoryMaintenanceScheduler,
    InventoryAlertService,
    InventoryIssueService,
    ShipmentEvidenceService,
  ],
  exports: [
    InventoryReservationService,
    InventoryMaintenanceService,
    InventoryAlertService,
    InventoryIssueService,
    ShipmentEvidenceService,
  ],
})
export class InventoryModule {}

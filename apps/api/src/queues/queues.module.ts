// SupplyBridge (c) 2026 www.djkz.top | 开发者: 微信 XTZDDJ / QQ 248197309 / admin@djkz.top
import { Module } from '@nestjs/common';
import { OutboxProcessor } from './outbox.processor';
import { OutboxQueue } from './outbox.queue';
import { OutboxRelayService } from './outbox-relay.service';
import { OutboxRecoveryService } from './outbox-recovery.service';
import { MockSupplierConnector } from '../connectors/mock-supplier.connector';
import { SupplierConnectorRouter } from '../connectors/supplier-connector.router';
import { MockCatalogConnector } from '../connectors/mock-catalog.connector';
import { MockAlibaba1688ProcurementClient } from '../integrations/mock-alibaba-procurement.client';
import { AlibabaProcurementService } from '../integrations/alibaba-procurement.service';
import { FulfillmentModule } from '../fulfillment/fulfillment.module';
import { InventoryModule } from '../inventory/inventory.module';
import { AlibabaBridgeModule } from '../integrations/connectors/alibaba-1688/alibaba-bridge.module';
import { IntegrationsModule } from '../integrations/integrations.module';

@Module({
  imports: [FulfillmentModule, InventoryModule, AlibabaBridgeModule, IntegrationsModule],
  providers: [
    MockSupplierConnector,
    SupplierConnectorRouter,
    MockCatalogConnector,
    MockAlibaba1688ProcurementClient,
    AlibabaProcurementService,
    OutboxProcessor,
    OutboxQueue,
    OutboxRelayService,
    OutboxRecoveryService,
  ],
  exports: [MockSupplierConnector, SupplierConnectorRouter, OutboxRelayService, OutboxRecoveryService, AlibabaProcurementService],
})
export class QueuesModule {}

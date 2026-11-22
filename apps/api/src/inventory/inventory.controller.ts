// SupplyBridge (c) 2026 www.djkz.top | 开发者: 微信 XTZDDJ / QQ 248197309 / admin@djkz.top
import { Body, Controller, Get, Param, Post, Query } from '@nestjs/common';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { Roles } from '../auth/decorators/auth.decorators';
import type { AccessTokenPayload } from '../auth/auth.types';
import { SyncInventoryDto } from '../catalog/dto/catalog.dto';
import { IssueActionDto, IssueQueryDto } from './dto/inventory-issue.dto';
import { InventoryAlertService } from './inventory-alert.service';
import { InventoryIssueService } from './inventory-issue.service';
import { InventoryMaintenanceService } from './inventory-maintenance.service';
import { InventoryService } from './inventory.service';
import { ShipmentEvidenceService } from './shipment-evidence.service';

@Controller('inventory')
export class InventoryController {
  constructor(
    private readonly inventory: InventoryService,
    private readonly maintenance: InventoryMaintenanceService,
    private readonly issues: InventoryIssueService,
    private readonly alerts: InventoryAlertService,
    private readonly shipmentEvidence: ShipmentEvidenceService,
  ) {}

  @Get()
  @Roles('PLATFORM_ADMIN', 'MERCHANT_ADMIN', 'MERCHANT_STAFF')
  list(@CurrentUser() user: AccessTokenPayload) {
    return this.inventory.list(user.tenantId);
  }

  @Get('alerts')
  @Roles('PLATFORM_ADMIN', 'MERCHANT_ADMIN', 'MERCHANT_STAFF')
  listAlerts(@CurrentUser() user: AccessTokenPayload) {
    return this.alerts.list(user.tenantId);
  }

  @Get('reconciliation-issues')
  @Roles('PLATFORM_ADMIN', 'MERCHANT_ADMIN', 'MERCHANT_STAFF', 'SUPPLIER_USER')
  listIssues(@CurrentUser() user: AccessTokenPayload, @Query() query: IssueQueryDto) {
    return this.issues.list(user, query);
  }

  @Get('reconciliation-issues/:id')
  @Roles('PLATFORM_ADMIN', 'MERCHANT_ADMIN', 'MERCHANT_STAFF', 'SUPPLIER_USER')
  getIssue(@CurrentUser() user: AccessTokenPayload, @Param('id') id: string) {
    return this.issues.get(user, id);
  }

  @Post('reconciliation-issues/:id/acknowledge')
  @Roles('PLATFORM_ADMIN', 'MERCHANT_ADMIN')
  acknowledge(@CurrentUser() user: AccessTokenPayload, @Param('id') id: string, @Body() dto: IssueActionDto) {
    return this.issues.act(user, id, 'ACKNOWLEDGE', dto);
  }

  @Post('reconciliation-issues/:id/resolve')
  @Roles('PLATFORM_ADMIN', 'MERCHANT_ADMIN')
  resolve(@CurrentUser() user: AccessTokenPayload, @Param('id') id: string, @Body() dto: IssueActionDto) {
    return this.issues.act(user, id, 'RESOLVE', dto);
  }

  @Post('reconciliation-issues/:id/ignore')
  @Roles('PLATFORM_ADMIN', 'MERCHANT_ADMIN')
  ignore(@CurrentUser() user: AccessTokenPayload, @Param('id') id: string, @Body() dto: IssueActionDto) {
    return this.issues.act(user, id, 'IGNORE', dto);
  }

  @Post('reconciliation-issues/:id/reopen')
  @Roles('PLATFORM_ADMIN', 'MERCHANT_ADMIN')
  reopen(@CurrentUser() user: AccessTokenPayload, @Param('id') id: string, @Body() dto: IssueActionDto) {
    return this.issues.act(user, id, 'REOPEN', dto);
  }

  @Post('shipment-evidence/scan')
  @Roles('PLATFORM_ADMIN', 'MERCHANT_ADMIN', 'MERCHANT_STAFF')
  scanShipmentEvidence(@CurrentUser() user: AccessTokenPayload) {
    return this.shipmentEvidence.scanTenant(user.tenantId);
  }
  @Post('sync')
  @Roles('PLATFORM_ADMIN', 'MERCHANT_ADMIN', 'MERCHANT_STAFF')
  sync(@CurrentUser() user: AccessTokenPayload, @Body() dto: SyncInventoryDto) {
    return this.inventory.triggerSync(user.tenantId, dto);
  }
}

// SupplyBridge (c) 2026 www.djkz.top | 开发者: 微信 XTZDDJ / QQ 248197309 / admin@djkz.top
import { Body, Controller, Get, Param, Post } from '@nestjs/common';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { Roles } from '../auth/decorators/auth.decorators';
import type { AccessTokenPayload } from '../auth/auth.types';
import { RejectDto, ShipmentDto } from './dto/procurement.dto';
import { CancelPurchaseOrderDto } from '../orders/dto/cancel-order.dto';
import { ManualVerificationDto, ResubmitPurchaseDto } from '../inventory/dto/inventory-issue.dto';
import { ProcurementService } from './procurement.service';
import { AlibabaProcurementService } from '../integrations/alibaba-procurement.service';
import { StartAlibabaPurchaseDto } from '../integrations/alibaba-procurement-dto';
import { PurchaseVerificationService } from './purchase-verification.service';

@Controller('purchase-orders')
export class ProcurementController {
  constructor(
    private readonly procurement: ProcurementService,
    private readonly verification: PurchaseVerificationService,
    private readonly alibabaProcurement: AlibabaProcurementService,
  ) {}

  @Get()
  list(@CurrentUser() user: AccessTokenPayload) {
    return this.procurement.list(user);
  }

  @Get('verifications')
  @Roles('PLATFORM_ADMIN', 'MERCHANT_ADMIN', 'MERCHANT_STAFF')
  listVerifications(@CurrentUser() user: AccessTokenPayload) {
    return this.verification.listVerifications(user);
  }

  @Get(':id')
  get(@CurrentUser() user: AccessTokenPayload, @Param('id') id: string) {
    return this.procurement.get(user, id);
  }


  @Post(':id/alibaba-start')
  @Roles('PLATFORM_ADMIN', 'MERCHANT_ADMIN', 'MERCHANT_STAFF')
  startAlibabaPurchase(
    @CurrentUser() user: AccessTokenPayload,
    @Param('id') id: string,
    @Body() dto: StartAlibabaPurchaseDto,
  ) {
    return this.alibabaProcurement.startPurchase(user, id, dto.previewId);
  }
  @Post(':id/accept')
  @Roles('SUPPLIER_USER')
  accept(@CurrentUser() user: AccessTokenPayload, @Param('id') id: string) {
    return this.procurement.accept(user, id);
  }

  @Post(':id/reject')
  @Roles('SUPPLIER_USER')
  accept2(@CurrentUser() user: AccessTokenPayload, @Param('id') id: string, @Body() dto: RejectDto) {
    return this.procurement.reject(user, id, dto);
  }

  @Post(':id/shipments')
  @Roles('SUPPLIER_USER')
  ship(@CurrentUser() user: AccessTokenPayload, @Param('id') id: string, @Body() dto: ShipmentDto) {
    return this.procurement.ship(user, id, dto);
  }

  @Post(':id/cancel')
  @Roles('SUPPLIER_USER')
  cancel(
    @CurrentUser() user: AccessTokenPayload,
    @Param('id') id: string,
    @Body() dto: CancelPurchaseOrderDto,
  ) {
    return this.procurement.supplierCancel(user, id, dto);
  }

  @Post(':id/verify')
  @Roles('PLATFORM_ADMIN', 'MERCHANT_ADMIN', 'MERCHANT_STAFF')
  verify(@CurrentUser() user: AccessTokenPayload, @Param('id') id: string) {
    return this.verification.verify(user, id);
  }

  @Post(':id/recheck')
  @Roles('PLATFORM_ADMIN', 'MERCHANT_ADMIN', 'MERCHANT_STAFF')
  recheck(@CurrentUser() user: AccessTokenPayload, @Param('id') id: string) {
    return this.verification.recheck(user, id);
  }
  @Post(':id/manual-evidence')
  @Roles('PLATFORM_ADMIN', 'MERCHANT_ADMIN')
  manualEvidence(@CurrentUser() user: AccessTokenPayload, @Param('id') id: string, @Body() dto: ManualVerificationDto) {
    return this.verification.recordManualEvidence(user, id, dto);
  }

  @Post(':id/resubmit')
  @Roles('PLATFORM_ADMIN', 'MERCHANT_ADMIN')
  resubmit(@CurrentUser() user: AccessTokenPayload, @Param('id') id: string, @Body() dto: ResubmitPurchaseDto) {
    return this.verification.resubmit(user, id, dto);
  }

  @Post(':id/manual-approval')
  @Roles('PLATFORM_ADMIN', 'MERCHANT_ADMIN')
  approve(@CurrentUser() user: AccessTokenPayload, @Param('id') id: string) {
    return this.procurement.approveManual(user, id);
  }

  @Post(':id/receive')
  @Roles('PLATFORM_ADMIN', 'MERCHANT_ADMIN', 'MERCHANT_STAFF')
  receive(@CurrentUser() user: AccessTokenPayload, @Param('id') id: string) {
    return this.procurement.receive(user, id);
  }
}

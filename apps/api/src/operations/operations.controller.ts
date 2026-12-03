// SupplyBridge (c) 2026 www.djkz.top | 开发者: 微信 XTZDDJ / QQ 248197309 / admin@djkz.top
import { Body, Controller, Get, NotFoundException, Param, Post, Query } from '@nestjs/common';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { Roles } from '../auth/decorators/auth.decorators';
import type { AccessTokenPayload } from '../auth/auth.types';
import { OperationsInspectionService } from './operations-inspection.service';
import { PurchaseExceptionService } from './purchase-exception.service';
import { ManualReviewConclusionDto } from './dto/manual-review.dto';

@Controller('operations')
export class OperationsController {
  constructor(
    private readonly inspection: OperationsInspectionService,
    private readonly exceptions: PurchaseExceptionService,
  ) {}

  @Get('summary')
  @Roles('PLATFORM_ADMIN', 'MERCHANT_ADMIN', 'MERCHANT_STAFF', 'SUPPLIER_USER')
  summary(@CurrentUser() user: AccessTokenPayload, @Query('agedMs') agedMs?: string) {
    return this.inspection.summary(user, OperationsInspectionService.agedMs(agedMs));
  }

  @Get('inspection')
  @Roles('PLATFORM_ADMIN', 'MERCHANT_ADMIN', 'MERCHANT_STAFF', 'SUPPLIER_USER')
  inspect(@CurrentUser() user: AccessTokenPayload, @Query('agedMs') agedMs?: string) {
    return this.inspection.inspect(user, OperationsInspectionService.agedMs(agedMs));
  }

  @Get('outbox-orphans')
  @Roles('PLATFORM_ADMIN', 'MERCHANT_ADMIN', 'MERCHANT_STAFF', 'SUPPLIER_USER')
  outboxOrphans(@CurrentUser() user: AccessTokenPayload) {
    return this.inspection.outboxOrphans(user);
  }

  @Post('outbox-tasks/:id/recover')
  @Roles('PLATFORM_ADMIN', 'MERCHANT_ADMIN', 'MERCHANT_STAFF')
  recoverOutbox(@CurrentUser() user: AccessTokenPayload, @Param('id') id: string) {
    return this.inspection.recoverOutbox(user, id);
  }

  @Get('dead-letters')
  @Roles('PLATFORM_ADMIN', 'MERCHANT_ADMIN', 'MERCHANT_STAFF')
  deadLetters(@CurrentUser() user: AccessTokenPayload) {
    return this.inspection.deadLetters(user);
  }

  @Post('dead-letters/:id/replay')
  @Roles('PLATFORM_ADMIN', 'MERCHANT_ADMIN')
  replayDeadLetter(@CurrentUser() user: AccessTokenPayload, @Param('id') id: string) {
    return this.inspection.replayDeadLetter(user, id);
  }

  @Get('purchase-exceptions')
  @Roles('PLATFORM_ADMIN', 'MERCHANT_ADMIN', 'MERCHANT_STAFF', 'SUPPLIER_USER')
  listPurchaseExceptions(
    @CurrentUser() user: AccessTokenPayload,
    @Query() query: Record<string, string | undefined>,
  ) {
    return this.exceptions.list(user, query);
  }

  @Get('purchase-exceptions/:id')
  @Roles('PLATFORM_ADMIN', 'MERCHANT_ADMIN', 'MERCHANT_STAFF', 'SUPPLIER_USER')
  async getPurchaseException(@CurrentUser() user: AccessTokenPayload, @Param('id') id: string) {
    const detail = await this.exceptions.detail(user, id);
    if (!detail) throw new NotFoundException('异常采购不存在或无权访问');
    return detail;
  }

  @Post('purchase-exceptions/:id/manual-review')
  @Roles('PLATFORM_ADMIN')
  async manualReviewPurchase(
    @CurrentUser() user: AccessTokenPayload,
    @Param('id') id: string,
    @Body() dto: ManualReviewConclusionDto,
  ) {
    const result = await this.exceptions.review(user, id, dto);
    if (!result) throw new NotFoundException('异常采购不存在');
    return result;
  }
}

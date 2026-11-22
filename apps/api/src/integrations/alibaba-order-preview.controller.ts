// SupplyBridge (c) 2026 www.djkz.top | 开发者: 微信 XTZDDJ / QQ 248197309 / admin@djkz.top
import { Body, Controller, Get, Param, Post } from '@nestjs/common';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { Roles } from '../auth/decorators/auth.decorators';
import type { AccessTokenPayload } from '../auth/auth.types';
import { CreateAlibabaOrderPreviewDto } from './order-preview-dto';
import { AlibabaOrderPreviewService } from './alibaba-order-preview.service';

@Controller('integrations/1688/order-previews')
@Roles('PLATFORM_ADMIN', 'MERCHANT_ADMIN', 'MERCHANT_STAFF')
export class AlibabaOrderPreviewController {
  constructor(private readonly previews: AlibabaOrderPreviewService) {}

  @Post()
  preview(@CurrentUser() user: AccessTokenPayload, @Body() dto: CreateAlibabaOrderPreviewDto) {
    return this.previews.preview(user, dto);
  }

  @Get(':id')
  get(@CurrentUser() user: AccessTokenPayload, @Param('id') id: string) {
    return this.previews.get(user, id);
  }

  @Post(':id/validate')
  validate(
    @CurrentUser() user: AccessTokenPayload,
    @Param('id') id: string,
    @Body() dto: CreateAlibabaOrderPreviewDto,
  ) {
    return this.previews.validate(user, id, dto);
  }
}

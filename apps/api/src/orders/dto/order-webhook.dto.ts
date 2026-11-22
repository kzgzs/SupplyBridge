// SupplyBridge (c) 2026 www.djkz.top | 开发者: 微信 XTZDDJ / QQ 248197309 / admin@djkz.top
import { Type } from 'class-transformer';
import {
  ArrayMinSize,
  IsArray,
  IsEnum,
  IsNumber,
  IsOptional,
  IsString,
  Min,
  ValidateNested,
} from 'class-validator';

export class IncomingOrderItemDto {
  @IsString()
  sku!: string;

  @IsString()
  title!: string;

  @IsNumber()
  @Min(1)
  quantity!: number;

  @IsNumber()
  @Min(0)
  salePrice!: number;
}

export class IncomingOrderDto {
  @IsString()
  eventId!: string;

  // 第四十九阶段：order.updated 表示同一外部订单的后续合法更新（不同 eventId）。
  @IsEnum(['order.created', 'order.paid', 'order.updated'])
  topic!: 'order.created' | 'order.paid' | 'order.updated';

  @IsString()
  externalOrderId!: string;

  @IsOptional()
  @IsString()
  orderNumber?: string;

  @IsString()
  status!: string;

  // WooCommerce 订单业务时间（ISO 8601），用于事件乱序判定；
  // 区别于服务端接收时间与 Webhook 发送时间，缺失时按状态机安全规则处理。
  @IsOptional()
  @IsString()
  dateCreated?: string;

  @IsOptional()
  @IsString()
  dateModified?: string;

  @IsOptional()
  @IsString()
  currency?: string;

  @IsArray()
  @ArrayMinSize(1)
  @ValidateNested({ each: true })
  @Type(() => IncomingOrderItemDto)
  items!: IncomingOrderItemDto[];

  @IsOptional()
  customerRef?: string;

  @IsOptional()
  shippingAddress?: Record<string, unknown>;
}

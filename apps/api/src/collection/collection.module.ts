// SupplyBridge (c) 2026 www.djkz.top | 开发者: 微信 XTZDDJ / QQ 248197309 / admin@djkz.top
import { Module } from '@nestjs/common';
import { CollectionController } from './collection.controller';
import { CollectionService } from './collection.service';
import { PublishService } from './publish.service';
import { TaobaoParser } from './taobao-parser';
import { TaobaoMtopConnector } from './taobao-mtop-connector';

@Module({
  controllers: [CollectionController],
  providers: [CollectionService, PublishService, TaobaoParser, TaobaoMtopConnector],
})
export class CollectionModule {}

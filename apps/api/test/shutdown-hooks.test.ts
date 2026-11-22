// SupplyBridge (c) 2026 www.djkz.top | 开发者: 微信 XTZDDJ / QQ 248197309 / admin@djkz.top
// REBUILT (Route B) — 依据 bootstrap/app-bootstrap.ts enableShutdownHooks 与各模块 OnModuleDestroy 约定。
// 原文件事故清零。验证启用 shutdown hooks 后 app.close 触发 OnModuleDestroy（优雅关闭机制）。
import { describe, expect, it, vi } from 'vitest';
import { Injectable, Module, type OnModuleDestroy } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';

const destroyed = vi.fn();
@Injectable()
class Disposable implements OnModuleDestroy {
  onModuleDestroy() { destroyed(); }
}
@Module({ providers: [Disposable] })
class ShutdownModule {}

describe('优雅关闭 hooks', () => {
  it('enableShutdownHooks 后 close 触发 OnModuleDestroy', async () => {
    const app = await NestFactory.create(ShutdownModule, { logger: false });
    app.enableShutdownHooks();
    await app.init();
    await app.close();
    expect(destroyed).toHaveBeenCalledTimes(1);
  });
});

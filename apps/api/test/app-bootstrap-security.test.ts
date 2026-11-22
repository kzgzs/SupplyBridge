// SupplyBridge (c) 2026 www.djkz.top | 开发者: 微信 XTZDDJ / QQ 248197309 / admin@djkz.top
// REBUILT (Route B) — 依据 bootstrap/app-bootstrap.ts configureHttpSecurity（镜像原件）。原文件事故清零。
// 对真实 Express 实例验证 Helmet 安全头与 trust proxy 默认不信任。
import { describe, expect, it, beforeAll, afterAll } from 'vitest';
import { Controller, Get, Module } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import request from 'supertest';
import { configureHttpSecurity } from '../src/bootstrap/app-bootstrap';

@Controller()
class PingController { @Get('ping') ping() { return { ok: true }; } }
@Module({ controllers: [PingController] })
class PingModule {}

describe('HTTP 安全装配', () => {
  let app: NestExpressApplication;
  beforeAll(async () => {
    app = await NestFactory.create<NestExpressApplication>(PingModule, { logger: false });
    configureHttpSecurity(app);
    await app.init();
  });
  afterAll(async () => { await app.close(); });

  it('Helmet 安全头存在', async () => {
    const res = await request(app.getHttpServer()).get('/ping').expect(200);
    expect(res.headers['x-content-type-options']).toBe('nosniff');
    expect(res.headers['x-frame-options']).toBeDefined();
  });

  it('trust proxy 默认 false（不无条件信任转发头）', () => {
    const express = app.getHttpAdapter().getInstance();
    expect(express.get('trust proxy')).toBe(false);
  });
});

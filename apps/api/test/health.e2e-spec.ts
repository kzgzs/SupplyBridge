// SupplyBridge (c) 2026 www.djkz.top | 开发者: 微信 XTZDDJ / QQ 248197309 / admin@djkz.top
import { Test, type INestApplication } from '@nestjs/testing';
import request from 'supertest';
import { describe, it, beforeAll, afterAll, expect } from 'vitest';
import { AppModule } from '../src/app.module';
import { API_PREFIX } from '@supplybridge/shared';

describe('Health (e2e)', () => {
  let app: INestApplication;

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = moduleRef.createNestApplication();
    app.setGlobalPrefix(API_PREFIX);
    await app.init();
  });

  afterAll(async () => {
    await app.close();
  });

  it('GET /health 返回 200 与健康状态', async () => {
    const res = await request(app.getHttpServer())
      .get(`${API_PREFIX}/health`)
      .expect(200);
    expect(res.body.status).toBe('ok');
    expect(res.body.service).toBe('supplybridge-api');
    expect(res.body.timestamp).toEqual(expect.any(String));
    expect(res.body.uptime).toEqual(expect.any(Number));
  });
});

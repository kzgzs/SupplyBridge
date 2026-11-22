// SupplyBridge (c) 2026 www.djkz.top | 开发者: 微信 XTZDDJ / QQ 248197309 / admin@djkz.top
import { INestApplication, ValidationPipe } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { NestExpressApplication } from '@nestjs/platform-express';
import helmet from 'helmet';
import { AppModule } from '../app.module';
import { API_PREFIX } from '@supplybridge/shared';
import { validateProductionEnv } from '../config/env.validation';
import { buildCorsOriginDelegate, getRuntimeConfig } from '../config/runtime-config';

/**
 * HTTP 安全装配：Helmet 安全头、可信代理、CORS。
 *
 * 独立为纯装配函数，便于在单元测试中对真实 Express 实例做行为验证。
 */
export function configureHttpSecurity(app: NestExpressApplication): void {
  const config = getRuntimeConfig();

  // JSON API：默认安全头全部适用；HSTS 仅在生产（HTTPS 反代就绪）时启用。
  app.use(helmet(config.isProduction ? undefined : { hsts: false }));

  // 默认 false：不无条件信任 X-Forwarded-For；由 TRUST_PROXY 显式开启。
  app.set('trust proxy', config.trustProxy);

  app.enableCors({
    origin: buildCorsOriginDelegate(config),
    credentials: true,
  });
}

/**
 * 创建并装配生产级 Nest 应用。
 * main.ts 与集成测试共用此入口，保证安全配置不被绕过。
 */
export async function createApplication(): Promise<INestApplication> {
  // 启动阶段 fail-fast：生产必需变量缺失时立即退出，不接受任何请求。
  validateProductionEnv(process.env);

  const app = await NestFactory.create<NestExpressApplication>(AppModule, {
    rawBody: true,
  });

  configureHttpSecurity(app);
  app.setGlobalPrefix(API_PREFIX);
  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
    }),
  );

  // 触发各模块已实现的 OnModuleDestroy（Prisma/Redis/BullMQ/调度器）优雅关闭。
  app.enableShutdownHooks();

  return app;
}

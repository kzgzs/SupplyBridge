// SupplyBridge (c) 2026 www.djkz.top | 开发者: 微信 XTZDDJ / QQ 248197309 / admin@djkz.top
import { createApplication } from './bootstrap/app-bootstrap';

async function bootstrap(): Promise<void> {
  const app = await createApplication();
  const port = Number(process.env.API_PORT ?? 3000);
  await app.listen(port);
}

void bootstrap();

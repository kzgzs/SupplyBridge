// SupplyBridge (c) 2026 www.djkz.top | 开发者: 微信 XTZDDJ / QQ 248197309 / admin@djkz.top
// 生产首个平台超管初始化（幂等：邮箱已存在则不动任何数据）。
// 用法（在 api 容器内执行，依赖容器内已有的 @prisma/client 与 DATABASE_URL）：
//   docker exec -i -e ADMIN_EMAIL=you@example.com -e ADMIN_PASSWORD='强密码' \
//     supplybridge-api node --input-type=module - < scripts/init-admin.mjs
import { PrismaClient } from '@prisma/client';
import { randomBytes, scryptSync } from 'node:crypto';

const email = (process.env.ADMIN_EMAIL ?? '').trim().toLowerCase();
const password = process.env.ADMIN_PASSWORD ?? '';
const tenantName = process.env.ADMIN_TENANT_NAME ?? 'SupplyBridge 平台';

if (!email || !email.includes('@')) { console.error('请设置 ADMIN_EMAIL（合法邮箱）'); process.exit(1); }
if (password.length < 10) { console.error('ADMIN_PASSWORD 至少 10 位，请用强密码'); process.exit(1); }

const prisma = new PrismaClient();
try {
  const existing = await prisma.user.findUnique({ where: { email } });
  if (existing) {
    console.log(`邮箱 ${email} 已存在，未做任何修改。忘记密码请走改密流程，不重复建号。`);
    process.exit(0);
  }
  const salt = randomBytes(16).toString('hex');
  const passwordHash = `scrypt$${salt}$${scryptSync(password, salt, 64).toString('hex')}`;
  const tenant = await prisma.tenant.create({
    data: {
      name: tenantName,
      status: 'ACTIVE',
      planId: 'platform',
      members: { create: { role: 'PLATFORM_ADMIN', user: { create: { email, passwordHash, name: '平台管理员' } } } },
    },
  });
  console.log(`完成：租户=${tenant.id} 超管=${email}。请立即登录并妥善保存密码。`);
} finally {
  await prisma.$disconnect();
}
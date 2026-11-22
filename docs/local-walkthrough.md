<!-- REBUILT (Route B) — 依据根 docker-compose.yml（dev）、.env.example、prisma/seed.ts、apps/api 与 apps/web dev 脚本、阶段提示词 https://zy.djkz.top/zy/9935/。原文件事故清零，按已恢复工程重写。 -->
# 本地联调走查

## 前置
Node >= 22、pnpm 12.15.0（corepack）、Docker。

## 启动数据层
```bash
cp .env.example .env   # 填写本地密码
docker compose up -d postgres redis
```
（完整 dev 栈含 mariadb/wordpress/wp-cli 见 github 基线 docker-compose.yml；当前根 compose 仅 postgres/redis。）

## 安装与数据库
```bash
pnpm install
pnpm db:generate
pnpm db:migrate
pnpm db:seed
```

## 启动应用
```bash
pnpm dev   # 并行启动 api(3000) 与 web(vite)
```
- API 健康：http://localhost:3000/api/v1/health
- 前端：VITE_API_BASE_URL=/api/v1，经 vite 代理到 API。

## 演示账号（seed）
- 平台管理员 admin@supplybridge.test / Admin12345
- 租户A 老板 owner-a@demo.test / Owner12345
- 供应商账号 supp-east@demo.test / Supplier123

## 第4阶段履约演示工具
```bash
pnpm exec tsx tools/phase4-setup.ts            # 建最小数据链，输出 ids
pnpm exec tsx tools/seed-phase4-inventory.ts <supplierProductId> 100
node tools/phase4-fulfill.mjs <email> <password> <purchaseOrderId>
```

## 测试
```bash
pnpm --filter @supplybridge/api run test    # vitest（读根 .env，需 postgres/redis）
pnpm --filter @supplybridge/web run test
```

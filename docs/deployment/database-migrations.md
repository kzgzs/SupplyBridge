<!-- REBUILT (Route B) — 依据 apps/api/Dockerfile migration 目标、prisma/migrations 全量链、根 package.json db 脚本、guard-prod-db.mjs、阶段提示词 https://zy.djkz.top/zy/9935/（第73/86/90阶段）。原文件事故清零，按已恢复迁移链重写。 -->
# 数据库迁移

## 原则
- 迁移可追溯、可回滚或有明确补偿方案；不凭空创造迁移历史。
- runtime 容器不执行迁移；迁移由运维独立操作（一次性 migration 目标或 `prisma migrate deploy`）。
- 开发库危险操作（migrate dev / seed / reset）前置 `guard-prod-db.mjs` 护栏，默认拒绝生产/远程库。

## 命令
```bash
pnpm db:generate          # prisma generate（根目录）
pnpm db:migrate           # guard-prod-db.mjs db:migrate && prisma migrate dev（仅本地）
pnpm db:deploy            # prisma migrate deploy（生产，无护栏但只前进不重置）
pnpm db:seed              # guard-prod-db.mjs db:seed && prisma db seed（仅本地）
pnpm db:reset             # guard-prod-db.mjs db:reset && prisma migrate reset --force（仅本地）
```
生产容器内迁移：
```bash
docker compose -f deploy/compose.production.yml --profile migration run --rm migrate
# 等价 node node_modules/prisma/build/index.js migrate deploy --schema=prisma/schema.prisma
```

## 护栏规则（guard-prod-db.mjs）
拒绝条件（任一）：NODE_ENV=production；SUPPLYBRIDGE_ENV=production/staging；DATABASE_URL 主机非本地回环；DATABASE_URL 缺失/无法解析。
豁免：`SUPPLYBRIDGE_ALLOW_PROD_DB_OPS=I_UNDERSTAND_THE_RISK`（人工显式设置，仍打印警告）。

## 迁移链验证（隔离库）
在独立 PostgreSQL（如 sb-recover-pg:55432）空库全量回放 `prisma/migrations`，再用 `prisma migrate diff` 对比实库确认零漂移。
不得对真实生产库执行未经批准的迁移或重置。

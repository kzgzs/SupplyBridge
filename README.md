# SupplyBridge SaaS

供应链自动推单平台：商城订单自动拆分、映射并推送至供应商，完成采购、物流与售后闭环。第 0 阶段仅搭建开发环境骨架与最小联通链路。

## 技术栈

| 层级     | 选型                                  |
| ------ | ----------------------------------- |
| 后端     | NestJS 11 + TypeScript（模块化单体）       |
| 前端     | Vue 3 + Vite + Element Plus         |
| 数据库    | PostgreSQL 16 + Prisma              |
| 异步任务   | Redis 7 + BullMQ                    |
| 本地基础设施 | Docker Compose                      |
| 商城插件   | WordPress + WooCommerce（PHP，独立管理依赖） |
| 测试     | Vitest + Supertest（后端）、PHPUnit（插件）  |
| 包管理    | pnpm workspace                      |

## 目录结构

```
supplybridge/
├── apps/
│   ├── api/          # NestJS 后端
│   └── web/          # Vue 3 管理后台
├── packages/
│   └── shared/       # 公共类型、枚举、校验
├── plugins/
│   └── woocommerce-supplybridge/  # WooCommerce 插件（PHP，独立）
├── prisma/           # Prisma schema 与迁移（后续阶段）
├── infra/            # docker / nginx / 脚本
├── docs/             # 架构、数据库、API 等文档
├── tests/            # 集成与端到端测试
├── docker-compose.yml
└── .env.example
```

## 前置要求

- Node.js >= 22（已启用 pnpm，通过 corepack）
- pnpm >= 12（`corepack enable pnpm`）
- Git
- Docker Desktop（使用 WSL 2 后端）

## 快速开始

### 1. 安装依赖

在项目根目录执行：

```bash
pnpm install
```

### 2. 准备环境变量

复制示例文件并填入本地开发值（不要提交真实密码）：

```bash
cp .env.example .env
```

### 3. 启动 PostgreSQL 与 Redis

```bash
docker compose up -d
docker compose ps
```

端口、账号密码均在 `.env` 中配置，默认 PostgreSQL 5432、Redis 6379。

### 4. 启动后端与前端

```bash
pnpm dev
```

- API：http://localhost:3000/api/v1/health
- 管理后台：http://localhost:5173 （页面会真实调用后端健康检查并显示连接状态）

## 构建与测试

```bash
# 构建所有 TS 工程
pnpm build

# 运行全部测试
pnpm test

# 仅后端
pnpm --filter @supplybridge/api test
pnpm --filter @supplybridge/api build

# 仅前端
pnpm --filter @supplybridge/web build
```

## 常用命令

```bash
# 停止基础设施（保留数据卷）
docker compose down

# 停止并删除数据卷（谨慎，会清空本地数据库）
docker compose down -v

# 查看基础设施日志
docker compose logs -f postgres redis
```

## 开发约定

- 所有 TypeScript 工程开启严格模式（`strict: true`），统一 Prettier 与 EditorConfig。
- 金额使用整数最小货币单位或 Decimal，禁止浮点数计算。
- 业务表统一 UUID 主键；数据迁移由 Prisma 管理。
- WooCommerce 插件的 PHP 依赖独立管理，不纳入 Node.js 构建。
- 第 0 阶段不生成完整业务模块，不使用静态假数据冒充后端能力。

## 阶段说明

当前为第 0 阶段：开发环境初始化、健康检查联通、基础设施 Compose 就绪。后续业务模块（auth、orders、procurement、integrations 等）按蓝图逐步添加。

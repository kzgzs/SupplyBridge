#
# SupplyBridge API 生产镜像（多阶段构建）
#
# 构建上下文必须为 monorepo 根目录（workspace 依赖与 prisma/ 在根目录）：
#   docker build -f apps/api/Dockerfile -t supplybridge-api:production .
#
# 本镜像：
# - 不包含任何 .env / 密钥 / 证书，全部配置由运行时环境变量注入；
# - runtime 启动命令不执行 prisma migrate / seed / reset，数据库变更由运维独立操作；
# - 以非 root 用户运行，node 为 PID 1 直接接收 SIGTERM，配合 Nest shutdown hooks 优雅关闭。
#
# 另有一次性 migration 目标（不随默认构建产出，需显式 --target migration 构建），
# 仅供运维手动执行 prisma migrate deploy，详见 docs/deployment/database-migrations.md。

ARG NODE_IMAGE=node:22-bookworm-slim
ARG PNPM_VERSION=12.15.0

# ---------------------------------------------------------------------------
# 基础阶段：统一 pnpm 工具链（版本与根 package.json packageManager 锁定一致）
# ---------------------------------------------------------------------------
FROM ${NODE_IMAGE} AS base
ARG PNPM_VERSION
ENV PNPM_HOME=/pnpm
ENV PATH=${PNPM_HOME}:${PATH}
# 离线/国内网络：corepack 与 pnpm 均走 npmmirror，避免 registry.npmjs.org 被阻断
ENV COREPACK_NPM_REGISTRY=https://registry.npmmirror.com
ENV npm_config_registry=https://registry.npmmirror.com
RUN corepack enable \
    && corepack prepare pnpm@${PNPM_VERSION} --activate
WORKDIR /app

# ---------------------------------------------------------------------------
# 依赖阶段：仅按锁文件安装可重复依赖
# ---------------------------------------------------------------------------
FROM base AS deps
COPY package.json pnpm-workspace.yaml pnpm-lock.yaml ./
COPY apps/api/package.json apps/api/package.json
COPY apps/web/package.json apps/web/package.json
COPY packages/shared/package.json packages/shared/package.json
RUN --mount=type=cache,id=supplybridge-pnpm,target=/pnpm/store \
    pnpm install --frozen-lockfile

# ---------------------------------------------------------------------------
# 构建阶段：shared 双格式产物 -> API 编译 -> Prisma Client 生成 -> 生产部署包
# ---------------------------------------------------------------------------
FROM deps AS build
COPY tsconfig.base.json ./
COPY packages/shared ./packages/shared
COPY apps/api ./apps/api
COPY prisma ./prisma
RUN pnpm --filter @supplybridge/shared build \
    && pnpm exec prisma generate --schema=prisma/schema.prisma \
    && pnpm --filter @supplybridge/api build
# pnpm deploy 输出仅含生产依赖与 workspace 包产物的自包含目录
RUN pnpm deploy --filter @supplybridge/api --prod /deploy/api
# 兜底：显式携带 prisma generate 产出的查询引擎与 Client（deploy 不保证收集该生成目录）
RUN set -e; \
    target_dir="$(echo /deploy/api/node_modules/.pnpm/@prisma+client@*/node_modules)"; \
    mkdir -p "${target_dir}/.prisma"; \
    cp -r /app/node_modules/.pnpm/@prisma+client@*/node_modules/.prisma/. "${target_dir}/.prisma/"

# ---------------------------------------------------------------------------
# 迁移阶段：一次性任务目标，必须显式构建 --target migration，默认 runtime 构建不包含
# 仅执行 prisma migrate deploy；无 seed、无 reset、不常驻，不放入 Compose 常驻服务
# ---------------------------------------------------------------------------
FROM build AS migration
# build 阶段已含 prisma CLI（根 devDependency）、schema 与 prisma/migrations 全量历史
# 直接以 node 调用 CLI 入口，避免 pnpm 在非特权用户下的写状态需求
USER node
ENTRYPOINT ["node", "node_modules/prisma/build/index.js"]
CMD ["migrate", "deploy", "--schema=prisma/schema.prisma"]

# ---------------------------------------------------------------------------
# 运行阶段：精简镜像、非 root、无 shell 包装启动
# ---------------------------------------------------------------------------
FROM ${NODE_IMAGE} AS runtime
ENV NODE_ENV=production
WORKDIR /app

# 复用基础镜像内置的非特权用户 node(uid=1000)
COPY --from=build --chown=node:node /deploy/api ./
# 构建期自检（不连接任何数据库/Redis）：确认 Prisma Client、workspace 包与入口产物完整
RUN node -e "require('@prisma/client'); require('@supplybridge/shared')" \
    && test -f dist/main.js

USER node
EXPOSE 3000
# exec 形式：node 作为 PID 1 直接接收 SIGTERM/SIGINT，不经 shell 吞信号
CMD ["node", "dist/main.js"]

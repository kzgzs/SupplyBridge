# SupplyBridge (c) 2026 www.djkz.top | 开发者: 微信 XTZDDJ / QQ 248197309 / admin@djkz.top
#
# SupplyBridge Web 生产镜像（多阶段构建，fresh clone 无需预置 dist）
# 构建上下文必须为 monorepo 根目录：
#   docker build -f apps/web/Dockerfile -t supplybridge-web:production .
# 阶段：node 编译 shared+web -> nginx-unprivileged 托管静态产物（非 root UID 101，端口 8080）。

ARG NODE_IMAGE=node:22-bookworm-slim
ARG PNPM_VERSION=12.15.0

FROM ${NODE_IMAGE} AS base
ARG PNPM_VERSION
ENV PNPM_HOME=/pnpm
ENV PATH=${PNPM_HOME}:${PATH}
# 离线/国内网络：corepack 与 pnpm 走 npmmirror，避免 registry.npmjs.org 被阻断
ENV COREPACK_NPM_REGISTRY=https://registry.npmmirror.com
ENV npm_config_registry=https://registry.npmmirror.com
RUN corepack enable \
    && corepack prepare pnpm@${PNPM_VERSION} --activate
WORKDIR /app

FROM base AS deps
COPY package.json pnpm-workspace.yaml pnpm-lock.yaml ./
COPY apps/api/package.json apps/api/package.json
COPY apps/web/package.json apps/web/package.json
COPY packages/shared/package.json packages/shared/package.json
RUN --mount=type=cache,id=supplybridge-pnpm,target=/pnpm/store \
    pnpm install --frozen-lockfile

FROM deps AS build
COPY tsconfig.base.json ./
COPY packages/shared ./packages/shared
COPY apps/web ./apps/web
# 未注入 VITE_API_BASE_URL 时前端默认 '/api/v1'，由边缘网关反代到 api
RUN pnpm --filter @supplybridge/shared build \
    && pnpm --filter @supplybridge/web build

FROM nginxinc/nginx-unprivileged:1.27-alpine AS runtime
COPY --chown=nginx:nginx deploy/nginx/web.conf /etc/nginx/conf.d/default.conf
COPY --chown=nginx:nginx --from=build /app/apps/web/dist /usr/share/nginx/html
USER 101
EXPOSE 8080
STOPSIGNAL SIGTERM
HEALTHCHECK --interval=15s --timeout=5s --start-period=5s --retries=5 \
  CMD wget -q -O /dev/null http://127.0.0.1:8080/ || exit 1
<!-- REBUILT (Route B) — 依据 apps/api/Dockerfile、apps/web/Dockerfile、deploy/compose.production.yml、deploy/nginx/nginx.conf、总体规划 https://zy.djkz.top/zy/9926/ 与阶段提示词 https://zy.djkz.top/zy/9935/（第76/91阶段）。原文件事故清零，按已恢复部署产物重写。 -->
# 生产部署

## 拓扑
边缘 Nginx（80/443）→ 前端静态站（web:8080，nginx-unprivileged）+ 后端 API（api:3000，NestJS，前缀 `/api/v1`）。
数据层 PostgreSQL 16 + Redis 7 仅栈内可达，不对外暴露端口。

## 镜像构建（构建上下文为 monorepo 根）
```bash
docker build -f apps/api/Dockerfile -t supplybridge-api:production .
docker build -f apps/web/Dockerfile -t supplybridge-web:production .
```
- API 镜像多阶段：base→deps→build→runtime；`pnpm deploy --prod` 产出自包含目录；非 root（node uid=1000）；`node dist/main.js` 作为 PID 1 直接接收 SIGTERM，配合 Nest shutdown hooks 优雅关闭。
- API 镜像不含任何 .env/密钥；runtime 不执行 migrate/seed/reset。
- 一次性迁移目标需显式 `--target migration` 构建，仅执行 `prisma migrate deploy`。
- web 镜像 nginx-unprivileged:1.27-alpine，UID 101，监听 8080，wget healthcheck。

## 启动
```bash
cp deploy/env.production.example .env   # 替换全部强密码/密钥
docker compose -f deploy/compose.production.yml up -d
```
迁移（一次性，独立运维操作）：
```bash
docker compose -f deploy/compose.production.yml --profile migration run --rm migrate
```

## 环境变量
见 `deploy/env.production.example`：NODE_ENV、HTTP_PORT、POSTGRES_*、REDIS_PASSWORD、JWT_SECRET、ALIBABA_1688_*、OAUTH_CREDENTIALS_KEY。
真实 .env 不得提交版本库或打入镜像。

## 健康检查
- API：`GET /api/v1/health` 返回 `{status:'ok',service:'supplybridge-api',timestamp,uptime}`。
- 容器 healthcheck 见 compose；宿主机巡检见 `host-monitoring.md`。

## 安全
- 边缘网关隐藏 server_tokens，加 X-Content-Type-Options/X-Frame-Options/Referrer-Policy。
- webhook 路径 `proxy_request_buffering off` 透传原始 body 以保证 HMAC 验签。
- 凭据 AES-256-GCM 加密（OAUTH_CREDENTIALS_KEY），日志脱敏。

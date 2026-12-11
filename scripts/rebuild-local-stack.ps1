# 重建本地验证栈镜像并原地重启 sb-local-api / sb-local-web / sb-local-nginx。
# 关键：不删除容器（不用 docker rm），只更新镜像 + docker restart，保留网络别名/端口/环境变量/restart 策略。
# 用法：pwsh -File scripts/rebuild-local-stack.ps1 [-SkipApi] [-SkipWeb]
param([switch]$SkipApi, [switch]$SkipWeb)
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
Set-Location $root

if (-not $SkipApi) {
  docker build -t supplybridge-api:production -f apps/api/Dockerfile .
  if ($LASTEXITCODE -ne 0) { throw 'api 镜像构建失败' }
}
if (-not $SkipWeb) {
  docker build -t supplybridge-web:production -f apps/web/Dockerfile .
  if ($LASTEXITCODE -ne 0) { throw 'web 镜像构建失败' }
}

# 确保容器存在（首次运行才 docker run，带 --restart unless-stopped 与网络别名）；已存在则仅 restart 换镜像。
if (-not $SkipApi) {
  $exists = docker ps -a --filter name=^/sb-local-api$ --format '{{.Names}}'
  if ($exists) {
    docker restart sb-local-api | Out-Null
  } else {
    docker run -d --name sb-local-api --network sb-local-net --network-alias api `
      -p 13000:3000 --restart unless-stopped `
      -e NODE_ENV=production -e API_PORT=3000 `
      -e DATABASE_URL='postgresql://supplybridge:local_dev_pg_2026@host.docker.internal:5432/supplybridge?schema=public' `
      -e REDIS_URL='redis://:local_dev_redis_2026@host.docker.internal:6379' `
      -e JWT_SECRET='zcuOsN5bQIDdRmHT824JpaEGfnKltPWkyjwSLo6B' `
      -e OAUTH_CREDENTIALS_KEY='VeA0m0rT1SrrgFJuVOavAmymqymF3qSTDY8b5gCurY8=' `
      -e CORS_ORIGINS='http://localhost:18081' `
      -e PAYMENTS_SANDBOX=1 `
      supplybridge-api:production | Out-Null
  }
}
if (-not $SkipWeb) {
  $exists = docker ps -a --filter name=^/sb-local-web$ --format '{{.Names}}'
  if ($exists) {
    docker restart sb-local-web | Out-Null
  } else {
    docker run -d --name sb-local-web --network sb-local-net --network-alias web `
      -p 18080:8080 --restart unless-stopped supplybridge-web:production | Out-Null
  }
}

# nginx 反代依赖 api/web 别名，重建后重启它，避免因上游短暂缺失导致崩溃循环。
$nginxExists = docker ps -a --filter name=^/sb-local-nginx$ --format '{{.Names}}'
if ($nginxExists) {
  docker restart sb-local-nginx | Out-Null
} else {
  docker run -d --name sb-local-nginx --network sb-local-net `
    -p 18081:80 --restart unless-stopped `
    -v "$root/deploy/nginx/nginx.conf:/etc/nginx/nginx.conf:ro" `
    nginx:1.27-alpine | Out-Null
}

Start-Sleep -Seconds 8
docker ps --filter name=sb-local --format '{{.Names}} {{.Status}}'

# 重建本地验证栈镜像并原样 recreate sb-local-api / sb-local-web（保留网络别名/端口/环境变量）。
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

if (-not $SkipApi) {
  docker stop sb-local-api | Out-Null; docker rm sb-local-api | Out-Null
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
if (-not $SkipWeb) {
  docker stop sb-local-web | Out-Null; docker rm sb-local-web | Out-Null
  docker run -d --name sb-local-web --network sb-local-net --network-alias web `
    -p 18080:8080 --restart unless-stopped supplybridge-web:production | Out-Null
}
Start-Sleep -Seconds 8
docker ps --filter name=sb-local --format '{{.Names}} {{.Status}}'
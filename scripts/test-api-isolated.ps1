# 隔离运行 API 全量测试：临时暂停本地生产 api 容器（避免 BullMQ 队列抢占），结束后无条件恢复。
# 用法：pwsh -File scripts/test-api-isolated.ps1
$ErrorActionPreference = 'Continue'
$root = Split-Path -Parent $PSScriptRoot
Set-Location $root
$container = 'sb-local-api'
$wasRunning = (docker inspect -f '{{.State.Running}}' $container 2>$null) -eq 'true'
if ($wasRunning) { docker pause $container | Out-Null; Write-Output "已暂停 $container（测试期间）" }
try {
  pnpm --filter '@supplybridge/api' test
  $code = $LASTEXITCODE
} finally {
  if ($wasRunning) { docker unpause $container | Out-Null; Write-Output "已恢复 $container" }
}
exit $code
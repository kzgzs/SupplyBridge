# SupplyBridge 一键提交并推送到 GitHub（PowerShell 版）
# 用法：.\scripts\push.ps1 "本次改动说明"
# 不带参数时自动用时间戳作为提交信息

param(
    [string]$Message = ""
)

Set-Location (Join-Path $PSScriptRoot "..")

if ([string]::IsNullOrWhiteSpace($Message)) {
    $Message = "自动提交 $(Get-Date -Format 'yyyy-MM-dd HH:mm:ss')"
}

Write-Host "==> 暂存所有改动"
git add .

Write-Host "==> 提交：$Message"
git commit -m $Message
if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }

Write-Host "==> 推送到 GitHub（绕过失效代理 + openssl）"
# 本机 v2rayN 代理(127.0.0.1:10808)不稳，清空 GitHub 代理直连；schannel 吊销检查离线会失败，改用 openssl
git -c http.sslBackend=openssl -c "http.https://github.com.proxy=" push origin main
if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }

Write-Host "==> 完成"

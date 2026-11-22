#!/usr/bin/env bash
# SupplyBridge (c) 2026 www.djkz.top | 开发者: 微信 XTZDDJ / QQ 248197309 / admin@djkz.top
# REBUILT (Route B) — 依据：docs/deployment/database-backup-restore.md、guard-prod-db.mjs 同款生产护栏。
# 原文件事故清零，按契约重写。用途：从 pg_dump custom 归档恢复数据库（默认拒绝生产/远程库）。
# 用法：restore-postgres.sh <备份.dump> [目标库名]
set -euo pipefail

DUMP="${1:?用法: restore-postgres.sh <备份.dump> [目标库名]}"
test -f "$DUMP" || { echo "[restore] 备份文件不存在: $DUMP" >&2; exit 1; }

# 生产护栏：与 guard-prod-db.mjs 一致
if [[ "${SUPPLYBRIDGE_ALLOW_PROD_DB_OPS:-}" != "I_UNDERSTAND_THE_RISK" ]]; then
  if [[ "${NODE_ENV:-}" == "production" || "${SUPPLYBRIDGE_ENV:-}" == "production" || "${SUPPLYBRIDGE_ENV:-}" == "staging" ]]; then
    echo "[restore] 拒绝：生产/staging 环境需显式豁免开关。" >&2; exit 1
  fi
fi

if [[ -n "${DATABASE_URL:-}" ]]; then
  export PGHOST="$(node -e 'console.log(new URL(process.env.DATABASE_URL).hostname)')"
  export PGPORT="$(node -e 'console.log(new URL(process.env.DATABASE_URL).port||5432)')"
  export PGUSER="$(node -e 'console.log(decodeURIComponent(new URL(process.env.DATABASE_URL).username))')"
  export PGPASSWORD="$(node -e 'console.log(decodeURIComponent(new URL(process.env.DATABASE_URL).password))')"
  export PGDATABASE="$(node -e 'console.log(new URL(process.env.DATABASE_URL).pathname.slice(1))')"
fi
: "${PGHOST:=localhost}" "${PGPORT:=5432}" "${PGUSER:=supplybridge}" "${PGDATABASE:=supplybridge}"
TARGET_DB="${2:-$PGDATABASE}"

if [[ "${SUPPLYBRIDGE_ALLOW_PROD_DB_OPS:-}" != "I_UNDERSTAND_THE_RISK" ]]; then
  case "$PGHOST" in localhost|127.0.0.1|::1|host.docker.internal) ;; *)
    echo "[restore] 拒绝：主机 $PGHOST 非本地回环。" >&2; exit 1 ;; esac
fi

echo "[restore] 校验归档"
pg_restore --list "$DUMP" > /dev/null

echo "[restore] 恢复到 ${PGHOST}:${PGPORT}/${TARGET_DB}（--clean --if-exists）"
pg_restore -h "$PGHOST" -p "$PGPORT" -U "$PGUSER" -d "$TARGET_DB" \
  --clean --if-exists --no-owner --no-privileges --exit-on-error "$DUMP"
echo "[restore] 完成"

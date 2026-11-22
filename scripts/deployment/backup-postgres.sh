#!/usr/bin/env bash
# SupplyBridge (c) 2026 www.djkz.top | 开发者: 微信 XTZDDJ / QQ 248197309 / admin@djkz.top
# REBUILT (Route B) — 依据：docs/deployment/database-backup-restore.md 契约、apps/api/Dockerfile
# 运维独立操作数据库原则、docker-compose.yml postgres 服务定义。原文件事故清零，按契约重写。
# 用途：对 SupplyBridge PostgreSQL 做一致性物理备份（pg_dump custom 格式），带保留期与校验。
# 用法：backup-postgres.sh [备份目录]   环境变量：DATABASE_URL 或 PGHOST/PGPORT/PGUSER/PGPASSWORD/PGDATABASE
set -euo pipefail

BACKUP_DIR="${1:-${SUPPLYBRIDGE_BACKUP_DIR:-./backups/postgres}}"
RETENTION_DAYS="${SUPPLYBRIDGE_BACKUP_RETENTION_DAYS:-14}"
STAMP="$(date -u +%Y%m%dT%H%M%SZ)"
mkdir -p "$BACKUP_DIR"

if [[ -n "${DATABASE_URL:-}" ]]; then
  export PGHOST="$(node -e 'console.log(new URL(process.env.DATABASE_URL).hostname)')"
  export PGPORT="$(node -e 'console.log(new URL(process.env.DATABASE_URL).port||5432)')"
  export PGUSER="$(node -e 'console.log(decodeURIComponent(new URL(process.env.DATABASE_URL).username))')"
  export PGPASSWORD="$(node -e 'console.log(decodeURIComponent(new URL(process.env.DATABASE_URL).password))')"
  export PGDATABASE="$(node -e 'console.log(new URL(process.env.DATABASE_URL).pathname.slice(1))')"
fi
: "${PGHOST:=localhost}" "${PGPORT:=5432}" "${PGUSER:=supplybridge}" "${PGDATABASE:=supplybridge}"

OUT="$BACKUP_DIR/supplybridge-${STAMP}.dump"
echo "[backup] 目标 ${PGHOST}:${PGPORT}/${PGDATABASE} -> ${OUT}"
pg_dump -h "$PGHOST" -p "$PGPORT" -U "$PGUSER" -d "$PGDATABASE" \
  --format=custom --compress=6 --no-owner --no-privileges --file "$OUT"

# 校验：列出归档目录，确认非空且可读取
pg_restore --list "$OUT" > "$OUT.list"
test -s "$OUT.list"
echo "[backup] 校验通过，对象数：$(grep -c ';' "$OUT.list" || true)"

# 保留期清理（仅删除本脚本生成的 supplybridge-*.dump 及其 .list）
find "$BACKUP_DIR" -maxdepth 1 -name 'supplybridge-*.dump' -type f -mtime +"$RETENTION_DAYS" -print -delete
find "$BACKUP_DIR" -maxdepth 1 -name 'supplybridge-*.dump.list' -type f -mtime +"$RETENTION_DAYS" -print -delete
echo "[backup] 完成：$OUT"

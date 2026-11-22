<!-- REBUILT (Route B) — 依据 scripts/deployment/backup-postgres.sh、restore-postgres.sh、阶段提示词 https://zy.djkz.top/zy/9935/（第77/90阶段 PG16 隔离备份恢复演练）。原文件事故清零，按已恢复脚本重写。 -->
# 数据库备份与恢复

## 备份
```bash
scripts/deployment/backup-postgres.sh [备份目录]
```
- 使用 `pg_dump --format=custom --compress=6 --no-owner --no-privileges`。
- 连接参数来自 DATABASE_URL（自动解析）或 PGHOST/PGPORT/PGUSER/PGPASSWORD/PGDATABASE。
- 备份后 `pg_restore --list` 校验归档可读且非空。
- 保留期 `SUPPLYBRIDGE_BACKUP_RETENTION_DAYS`（默认14天），仅清理本脚本生成的 `supplybridge-*.dump[.list]`。

## 恢复
```bash
scripts/deployment/restore-postgres.sh <备份.dump> [目标库名]
```
- 与 guard-prod-db.mjs 同款生产护栏：默认拒绝生产/远程库，需显式豁免开关。
- `pg_restore --clean --if-exists --no-owner --no-privileges --exit-on-error`。

## 演练纪律
- 恢复演练必须使用隔离数据库，不得覆盖生产数据。
- 未经验证的备份不得当作可恢复备份。
- 二进制备份/数据库文件不能用源码重写逻辑伪造。

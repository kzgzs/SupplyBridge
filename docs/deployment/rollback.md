<!-- REBUILT (Route B) — 依据 deploy/compose.production.yml、apps/api/Dockerfile、database-migrations.md、阶段提示词 https://zy.djkz.top/zy/9935/（第91阶段升级回滚）。原文件事故清零，按部署产物重写。 -->
# 升级与回滚

## 升级
1. 备份数据库（backup-postgres.sh）。
2. 构建新镜像（保留上一版本 tag，如 supplybridge-api:production-<date>）。
3. 先执行一次性迁移（migrate profile），确认迁移成功。
4. `docker compose -f deploy/compose.production.yml up -d` 滚动替换 api/web。
5. 健康检查通过后观察日志与巡检。

## 回滚
- 应用回滚：将 compose 镜像 tag 指回上一版本并 `up -d`。
- 数据库回滚：迁移须可回滚或有补偿方案；优先用备份恢复到隔离库验证后再切换，不得直接对生产库 reset。
- 回滚前确认迁移是否可逆；不可逆迁移需补偿脚本而非删除历史。

## 纪律
- 不执行危险递归删除/磁盘操作。
- 回滚操作保留快照与记录，原始备份不被覆盖。

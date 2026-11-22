<!-- REBUILT (Route B) — 依据 scripts/deployment/check-docker-host-health.sh、deploy/systemd/*、deploy/host-monitoring.env.example、阶段提示词 https://zy.djkz.top/zy/9935/（第91阶段）。原文件事故清零，按已恢复脚本重写。 -->
# 宿主机监控

## 巡检脚本
`scripts/deployment/check-docker-host-health.sh` 检查：磁盘使用率、内存、每核负载、Docker 守护进程、容器运行状态与健康检查、API/WEB HTTP 健康端点。
退出码：0=正常，1=告警，2=严重故障。

## 阈值配置
`deploy/host-monitoring.env.example`（复制为 /etc/supplybridge/host-monitoring.env）：
SB_WATCH_PATH、SB_DISK_WARN_PERCENT(80)、SB_DISK_CRIT_PERCENT(90)、SB_MEM_WARN_PERCENT(85)、SB_LOAD_WARN_PER_CORE(2.0)、SB_CONTAINERS、SB_API_HEALTH_URL、SB_WEB_HEALTH_URL。

## systemd 周期巡检
```bash
sudo cp deploy/systemd/supplybridge-host-monitor.service /etc/systemd/system/
sudo cp deploy/systemd/supplybridge-host-monitor.timer /etc/systemd/system/
sudo systemctl daemon-reload
sudo systemctl enable --now supplybridge-host-monitor.timer
```
- service：Type=oneshot，EnvironmentFile 加载阈值，SuccessExitStatus=0 1 2（告警/严重不触发失败重启，由日志/告警渠道消费）。
- timer：OnBootSec=2min，OnUnitActiveSec=5min。

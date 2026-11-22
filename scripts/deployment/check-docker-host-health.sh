#!/usr/bin/env bash
# SupplyBridge (c) 2026 www.djkz.top | 开发者: 微信 XTZDDJ / QQ 248197309 / admin@djkz.top
# REBUILT (Route B) — 依据：docs/deployment/host-monitoring.md 契约、deploy/systemd 定时器、
# docker-compose.yml 服务定义。原文件事故清零，按契约重写。
# 用途：宿主机与 Docker 栈健康巡检（磁盘/内存/负载/容器状态/健康检查/端口），供 systemd timer 周期调用。
# 退出码：0=全部正常；1=存在告警；2=存在严重故障。环境变量见 deploy/host-monitoring.env.example。
set -uo pipefail

DISK_WARN="${SB_DISK_WARN_PERCENT:-80}"
DISK_CRIT="${SB_DISK_CRIT_PERCENT:-90}"
MEM_WARN="${SB_MEM_WARN_PERCENT:-85}"
LOAD_WARN="${SB_LOAD_WARN_PER_CORE:-2.0}"
WATCH_PATH="${SB_WATCH_PATH:-/}"
CONTAINERS="${SB_CONTAINERS:-supplybridge-postgres supplybridge-redis supplybridge-api supplybridge-web supplybridge-nginx}"
API_HEALTH_URL="${SB_API_HEALTH_URL:-http://localhost:3000/api/v1/health}"
WEB_HEALTH_URL="${SB_WEB_HEALTH_URL:-http://localhost:8080/}"

warn=0; crit=0
log(){ printf '%s [%s] %s\n' "$(date -u +%FT%TZ)" "$1" "$2"; }
ok(){ log INFO "$1"; }
warning(){ log WARN "$1"; warn=1; }
critical(){ log CRIT "$1"; crit=1; }

# 磁盘
usage=$(df -P "$WATCH_PATH" | awk 'NR==2{gsub("%","",$5);print $5}')
if [[ "$usage" -ge "$DISK_CRIT" ]]; then critical "磁盘 ${WATCH_PATH} 使用率 ${usage}% >= ${DISK_CRIT}%"
elif [[ "$usage" -ge "$DISK_WARN" ]]; then warning "磁盘 ${WATCH_PATH} 使用率 ${usage}% >= ${DISK_WARN}%"
else ok "磁盘 ${WATCH_PATH} 使用率 ${usage}%"; fi

# 内存
if command -v free >/dev/null 2>&1; then
  mempct=$(free | awk '/Mem:/{printf "%.0f", $3/$2*100}')
  if [[ "$mempct" -ge "$MEM_WARN" ]]; then warning "内存使用率 ${mempct}% >= ${MEM_WARN}%"; else ok "内存使用率 ${mempct}%"; fi
fi

# 负载
cores=$(nproc 2>/dev/null || echo 1)
load1=$(awk '{print $1}' /proc/loadavg 2>/dev/null || echo 0)
over=$(awk -v l="$load1" -v c="$cores" -v t="$LOAD_WARN" 'BEGIN{print (l/c>t)?1:0}')
if [[ "$over" == "1" ]]; then warning "1分钟负载 ${load1}（${cores}核，阈值每核${LOAD_WARN}）"; else ok "1分钟负载 ${load1}/${cores}核"; fi

# Docker 守护进程
if ! docker info >/dev/null 2>&1; then critical "Docker 守护进程不可用"; fi

# 容器状态与健康
for c in $CONTAINERS; do
  state=$(docker inspect -f '{{.State.Status}}' "$c" 2>/dev/null || echo missing)
  health=$(docker inspect -f '{{if .State.Health}}{{.State.Health.Status}}{{else}}none{{end}}' "$c" 2>/dev/null || echo missing)
  if [[ "$state" != "running" ]]; then critical "容器 $c 状态=$state"; continue; fi
  case "$health" in
    unhealthy) critical "容器 $c 健康检查=unhealthy" ;;
    starting) warning "容器 $c 健康检查=starting" ;;
    *) ok "容器 $c running health=$health" ;;
  esac
done

# HTTP 健康端点
if command -v curl >/dev/null 2>&1; then
  code=$(curl -fsS -o /dev/null -w '%{http_code}' --max-time 5 "$API_HEALTH_URL" 2>/dev/null || echo 000)
  if [[ "$code" == "200" ]]; then ok "API 健康端点 200"; else critical "API 健康端点返回 $code"; fi
  code=$(curl -fsS -o /dev/null -w '%{http_code}' --max-time 5 "$WEB_HEALTH_URL" 2>/dev/null || echo 000)
  if [[ "$code" == "200" ]]; then ok "WEB 健康端点 200"; else warning "WEB 健康端点返回 $code"; fi
fi

if [[ "$crit" == "1" ]]; then log CRIT "巡检结论：严重故障"; exit 2; fi
if [[ "$warn" == "1" ]]; then log WARN "巡检结论：存在告警"; exit 1; fi
log INFO "巡检结论：全部正常"; exit 0

# SupplyBridge Docker 配置教程（大白话版）

> 目标：让你在一台装了 Docker 的电脑/服务器上，把整个 SupplyBridge（控制台网页 + 后端 + 数据库 + 缓存 + 网关）一条命令跑起来。
> 你不需要懂 Node、不需要装 PHP、不需要手动建数据库——Docker 会把这一切打包好。
> 
> 配套文件：`deploy/compose.production.yml`（编排）、`apps/api/Dockerfile`、`apps/web/Dockerfile`、`deploy/env.production.example`（配置模板）、`deploy/nginx/`（网关配置）。

---

## 一、先搞懂 Docker 在这里干了啥（30 秒）

把整个系统想象成 5 个“集装箱”（容器），Docker 负责把它们一起搬起来、接好线：

| 集装箱      | 作用                          | 对外端口            |
| -------- | --------------------------- | --------------- |
| postgres | 数据库，存所有数据                   | 不对外（内部 5432）    |
| redis    | 缓存 + 任务队列，保证订单不丢不重          | 不对外（内部 6379）    |
| api      | 后端大脑（Node.js）               | 不对外（内部 3000）    |
| web      | 控制台网页（静态文件）                 | 不对外（内部 8080）    |
| nginx    | 大门/网关，把 `/api/` 转给后端、其余转给网页 | **80（你浏览器访问的）** |

你浏览器只访问 nginx 的 80 端口，其它都在内部互通。数据存在“数据卷”里，**删容器不丢数据，删卷才丢**。

---

## 二、准备工作

### 1. 装 Docker

- **Windows / Mac 个人电脑**：装 **Docker Desktop**（官网下载，一路下一步），装完启动它，看到小鲸鱼图标常亮即可。
- **Linux 服务器**：装 Docker Engine + Compose 插件。常用一键脚本：
  
  ```bash
  curl -fsSL https://get.docker.com | sh
  systemctl enable --now docker
  docker compose version   # 能输出版本号就说明好了
  ```

### 2. 拿到项目代码

把整个 `supplybridge` 项目放到机器上（git clone 或拷贝整个文件夹）。**注意：必须保留完整目录结构**，因为构建时要从项目根目录读取 shared、api、web、prisma、lock 文件。

### 3. 确认目录里有这些文件

```
supplybridge/
├─ deploy/compose.production.yml
├─ deploy/env.production.example
├─ deploy/nginx/nginx.conf
├─ apps/api/Dockerfile
├─ apps/web/Dockerfile
├─ pnpm-lock.yaml
└─ prisma/...
```

---

## 三、填配置（最关键的一步）

### 1. 复制配置模板

在项目根目录：

```bash
cp deploy/env.production.example deploy/.env
```

（Windows PowerShell：`Copy-Item deploy/env.production.example deploy/.env`）

### 2. 打开 `deploy/.env`，把带 CHANGE_ME 的都换成你自己的强密码/密钥

| 配置项                         | 填什么                                              | 说明                  |
| --------------------------- | ------------------------------------------------ | ------------------- |
| `POSTGRES_PASSWORD`         | 一串长随机密码                                          | 数据库密码，别用默认的         |
| `REDIS_PASSWORD`            | 一串长随机密码                                          | 缓存密码                |
| `JWT_SECRET`                | ≥32 位随机字符串                                       | 登录令牌签名密钥，泄露=别人能伪造登录 |
| `OAUTH_CREDENTIALS_KEY`     | 32 字节 base64（44 字符）                              | 加密 1688 令牌用         |
| `ALIBABA_1688_APP_KEY`      | 1688 开放平台 AppKey                                 | 没有可先留空，用模拟连接器演示     |
| `ALIBABA_1688_APP_SECRET`   | 1688 AppSecret                                   | 同上                  |
| `ALIBABA_1688_REDIRECT_URI` | `https://你的域名/api/v1/integrations/1688/callback` | OAuth 回调地址          |
| `HTTP_PORT`                 | 80（或改成别的，如 8080）                                 | 浏览器访问的端口            |

生成随机密钥的小技巧：

```bash
# JWT_SECRET（32+ 字符）
openssl rand -hex 32
# OAUTH_CREDENTIALS_KEY（32 字节 base64）
openssl rand -base64 32
```

（Windows 没有 openssl 可用 PowerShell：`[Convert]::ToBase64String((1..32 | %{Get-Random -Max 256}))`）

> 大白话：这一步就是“给数据库、缓存、登录、1688 各配一把钥匙”。**生产环境千万别用模板里的 CHANGE_ME 默认值。**

---

## 四、一条命令启动

在项目根目录执行：

```bash
docker compose -f deploy/compose.production.yml --env-file deploy/.env up -d --build
```

解释：

- `-f deploy/compose.production.yml`：用生产编排文件。
- `--env-file deploy/.env`：读你刚填的配置。
- `up -d`：后台启动所有集装箱。
- `--build`：先构建 api/web 镜像（第一次会久一点，要下载基础镜像、装依赖、编译）。

第一次构建可能 5–15 分钟（看网速）。看到 `Started` / `Running` 一堆容器就成功了。

---

## 五、初始化数据库（建表）

容器起来后，数据库还是空的，需要“迁移”建表。**这一步只做一次**（以后更新版本如有新迁移再跑）：

```bash
docker compose -f deploy/compose.production.yml --env-file deploy/.env --profile migration run --rm migrate
```

- 它用一个专门的 migrate 集装箱执行 `prisma migrate deploy`，把 19 个迁移按顺序应用到数据库。
- 跑完自动删除该集装箱（`--rm`）。
- 看到 `All migrations have been successfully applied` 就 OK。

> 注意：运行时**不会**自动建表/塞测试数据/重置库，这是故意的安全设计。建表必须你手动跑上面这条。

---

## 六、验证跑起来了没

1. 浏览器打开 `http://服务器IP/`（本机就是 `http://localhost/`，若改了 HTTP_PORT 就加端口）。应看到控制台登录页。
2. 健康检查：浏览器或命令访问 `http://服务器IP/api/v1/health`，返回正常即后端活着。
3. 看容器状态：
   
   ```bash
   docker compose -f deploy/compose.production.yml --env-file deploy/.env ps
   ```
   
   postgres/redis 应为 `healthy`，api 为 `healthy`，web/nginx 为 `running`。

---

## 七、日常常用命令

```bash
# 看所有容器日志（实时）
docker compose -f deploy/compose.production.yml --env-file deploy/.env logs -f

# 只看后端日志
docker compose -f deploy/compose.production.yml --env-file deploy/.env logs -f api

# 停止（不删数据）
docker compose -f deploy/compose.production.yml --env-file deploy/.env stop

# 启动
docker compose -f deploy/compose.production.yml --env-file deploy/.env start

# 更新代码后重新构建并重启
docker compose -f deploy/compose.production.yml --env-file deploy/.env up -d --build

# 彻底停止并删除容器（数据卷还在，数据不丢）
docker compose -f deploy/compose.production.yml --env-file deploy/.env down
```

> ⚠️ **千万别加 `-v`**（`down -v` 会删数据卷=删库）。数据在 `supplybridge-production_postgres_data` 等卷里，只要不删卷，数据一直在。

---

## 八、数据备份（强烈建议）

```bash
# 备份数据库到文件
docker exec supplybridge-postgres pg_dump -U supplybridge supplybridge > backup.sql

# 恢复
docker exec -i supplybridge-postgres psql -U supplybridge supplybridge < backup.sql
```

（容器名以 `compose.production.yml` 里的 `container_name` 为准：supplybridge-postgres。）

---

## 九、常见问题排查

| 现象                          | 原因                  | 解决                                                                                              |
| --------------------------- | ------------------- | ----------------------------------------------------------------------------------------------- |
| 端口 80 被占用                   | 本机已有 nginx/IIS/宝塔   | 改 `.env` 的 `HTTP_PORT=8080`，访问加端口；或停掉占用者                                                        |
| 容器名冲突 supplybridge-postgres | 同时跑了开发版 compose     | 生产和开发的 container_name 相同，**别同时跑**；先 `docker stop supplybridge-postgres supplybridge-redis` 再启生产 |
| 构建卡在下载镜像                    | 网络慢/被墙              | 配置 Docker 镜像加速器，或挂代理                                                                            |
| api 一直 unhealthy            | 数据库没迁移/密码错          | 先跑第五步迁移；核对 `.env` 密码与 compose 一致                                                                |
| 迁移报连接失败                     | postgres 还没 healthy | 等几秒再跑 migrate；`docker logs supplybridge-postgres` 看原因                                           |
| 网页打开但接口 404                 | nginx 没起/配置错        | `docker logs supplybridge-nginx`；确认 `deploy/nginx/nginx.conf` 存在                                |
| 登录不了/没账号                    | 生产库是空的              | 生产不自动塞账号；用超管初始化流程创建第一个 PLATFORM_ADMIN（见部署文档/seed 说明）                                            |

---

## 十、和“宝塔部署”怎么选

- **Docker**：适合“一台干净服务器、想一键全包、不想手动装环境”。本教程就是。
- **宝塔**：适合“已有宝塔面板、习惯面板操作、服务器上还有别的站”。见《宝塔最新配置教程.md》。
- 两者跑的是同一套代码，数据可互通（都是 PostgreSQL）。**不要在同一台机器同时用两种方式跑同一个库。**

---

## 十一、安全提醒（生产必读）

1. `.env` 里的密钥全部换成强随机值，别提交到 git。
2. 对外尽量上 HTTPS（在 nginx 前再加一层证书，或用宝塔/云厂商 SSL）。
3. 数据库/Redis 端口不要对外暴露（compose 默认已不暴露，保持）。
4. 定期备份数据库（第八节）。
5. 1688 AppKey/AppSecret 是敏感凭据，妥善保管。
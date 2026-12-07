# SupplyBridge 宝塔非 Docker 部署教程 v3（可视化版）

**适用：** 宝塔面板（腾讯云专享版实测）+ 已装 Nginx / Redis / PostgreSQL管理器 / Node 环境。全程以面板图形界面为主，只有 monorepo 安装、编译、迁移这几件面板做不了的事用终端命令（合计约 10 行）。

**实测环境（2026-12-07 于本机面板核对）：**

- 已装：Nginx 1.28.1、Redis 7.4.12、PostgreSQL管理器 3.2、进程守护管理器 3.0.6、宝塔SSH终端；Node 命令行版本 v26.14.0。
- 【网站】页原生带 **PHP项目 / Node项目 / HTML项目 / 反向代理** 等页签，**不需要另装"Node项目管理器"插件**。
- PgSQL 里已存在 `supplybridge` 库和同名用户，访问权限=本地服务器。
- 多个 WordPress 站点共用本机 Redis，**无密码**。
- `sb.djkz.top` 已解析；面板里**尚未创建**该站点（Node 项目列表、HTML 项目列表均为空）。

> 本教程不要求删除现有项目、重建数据库或重装软件；已有文件与数据全部保留。

---

## 一、先回答 Redis 密码问题（结论：不设密码）

**不需要给 Redis 设密码，也不必单独再装一个 Redis。** 做法：

1. Redis 保持现状（无密码），WordPress 各站零改动。
2. 安全前提：Redis 只监听本机。打开 软件商店 → Redis →【配置文件】，确认有 `bind 127.0.0.1`（宝塔默认即本机；面板也明确警告"请勿开启Redis外网访问权限"）。若看到 `bind 0.0.0.0`，改成 `bind 127.0.0.1` 后点【保存】→【重载配置】。云服务器安全组不放行 6379。
3. SupplyBridge 用**独立 db 编号**与 WP 隔离：`REDIS_URL=redis://127.0.0.1:6379/5`（WP 默认用 db 0，互不干扰）。代码用 ioredis 直连连接串，密码可选、db 编号可选，均已支持。

不推荐的替代方案：给 Redis 设密码则每个 WP 的 `wp-config.php` 都要加 `WP_REDIS_PASSWORD`，改动面大；另起一个 Redis 实例则浪费资源。两者都没必要。

注意：Docker 部署栈里的 Redis 是容器私有的（带密码、不对外），与本机这个 Redis 是两回事，互不影响。

---

## 二、部署结构

| 部件 | 运行方式 | 宝塔里在哪 |
| --- | --- | --- |
| Vue 管理网页 | 静态文件 | 【网站】→【HTML项目】站点，目录指向 `apps/web/dist` |
| NestJS API | Node 进程，监听 3000 | 【网站】→【Node项目】 |
| `/api/` 转发 | 站点级路径反代 | 站点设置 →【反向代理】 |
| PostgreSQL | 本机服务 | 【数据库】→【PgSQL】 |
| Redis | 本机服务，无密码、db5 隔离 | 软件商店 → Redis |

域名统一用 `sb.djkz.top`：`/` 走静态网页，`/api/` 转给 `127.0.0.1:3000`，前后端同源，无跨域问题。5432 / 6379 / 3000 都不对公网开放。

---

## 三、PostgreSQL（图形界面）

1. 【数据库】→【PgSQL】→【数据库列表】：本机已有 `supplybridge` 库与用户，直接用。新机器则点【添加数据库】：库名/用户名 `supplybridge`、强密码、访问权限选**本地服务器**。
2. 列表里【权限】弹窗只改"访问权限"，保持**本地服务器**即可；【改密】可换密码；【备份】建议配定时备份。
3. **public 架构权限**：面板没有图形入口。仅当迁移报 `permission denied for schema public` 时，在宝塔SSH终端执行一行（postgres 管理员密码在 PgSQL 页【Postgres密码】按钮查看/设置）：

```bash
psql -U postgres -d supplybridge -c "GRANT USAGE, CREATE ON SCHEMA public TO supplybridge;"
```

宝塔 PgSQL 管理器建的库通常所有者就是应用用户、自带权限，多数情况这一步用不到。**不要**删库重建，**不要**把应用账号提为超级用户。

---

## 四、Redis（图形界面）

按第一节执行：不设密码；【配置文件】确认 `bind 127.0.0.1`；服务保持开启。其余（性能调整、持久化）保持默认即可。

---

## 五、上传代码与安装依赖（终端，3 行）

1. 宝塔【文件】进入 `/www/wwwroot/`，上传 `supplybridge-deploy.zip` 并解压为 `supplybridge`（已有目录则覆盖更新，保留 `deploy/.env` 等自有文件）。
2. 宝塔SSH终端：

```bash
cd /www/wwwroot/supplybridge
pnpm install --registry=https://registry.npmmirror.com
pnpm --filter @supplybridge/shared build && pnpm exec prisma generate
```

pnpm 用面板 Node 环境自带的 12.x；**不要**在 `apps/api` 里单独 npm install，**不要**在 Node 项目【模块管理】里点一键安装。

---

## 六、根目录 `.env`（宝塔文件编辑器）

【文件】里把 `.env.example` 复制为 `.env`，编辑填写（Prisma 迁移读它）：

```dotenv
NODE_ENV=production
API_PORT=3000
DATABASE_URL=postgresql://supplybridge:数据库密码@127.0.0.1:5432/supplybridge?schema=public
REDIS_URL=redis://127.0.0.1:6379/5
JWT_SECRET=至少32位随机字符串
OAUTH_CREDENTIALS_KEY=32字节Base64或64位十六进制
CORS_ORIGINS=https://sb.djkz.top
ALIBABA_1688_REDIRECT_URI=https://sb.djkz.top/api/v1/integrations/1688/callback
```

要点：

- `CORS_ORIGINS` **不带末尾斜杠**、不带 `/api`、不写 `*`（生产守卫会拒启带斜杠的值，Docker 线已踩过坑）。
- 数据库密码尽量纯字母数字，避免 URL 特殊字符转义问题。
- **Node 运行时不读这个 `.env`**（代码只认进程环境变量），同一套变量还要填进 Node 项目的环境变量（第八节）。
- `.env` 不入库、不发聊天。

---

## 七、编译与迁移（终端，3 行）

```bash
pnpm --filter @supplybridge/api build
pnpm --filter @supplybridge/web build
pnpm db:deploy
```

- 第一行后到【文件】确认 `apps/api/dist/main.js` 真实存在，再建 Node 项目；不存在就先修构建错误，不要反复点启动。
- 第二行产物在 `apps/web/dist/`。
- `db:deploy` 只应用已有迁移。**禁止** `db:reset` / `migrate reset` / `db:seed`。

---

## 八、Node 项目托管 API（图形界面）

【网站】→【Node项目】→【添加项目】，按实测表单填：

| 字段 | 值 |
| --- | --- |
| 项目目录 | `/www/wwwroot/supplybridge/apps/api` |
| 项目名称 | `supplybridge-api` |
| 启动选项 | 选目录后自动读 package.json 的 scripts，选 `start`（即 `node dist/main.js`）；没有就选"自定义启动命令"填 `node dist/main.js` |
| Node版本 | v26.14.0 |
| 包管理器 | pnpm |
| 不安装node_module | **勾选**（依赖已在根目录装好） |
| 更多配置→运行用户 | www |
| 更多配置→项目端口 | 3000 |

确定后：

1. 打开该项目的【设置】→【环境变量】，把第六节整套变量填进去（NODE_ENV、API_PORT、DATABASE_URL、REDIS_URL、JWT_SECRET、OAUTH_CREDENTIALS_KEY、CORS_ORIGINS、1688 回调）。
2. 列表看状态"运行中"、有 PID；【项目日志】排查错误。
3. 若日志报权限错误，终端执行一次 `chown -R www:www /www/wwwroot/supplybridge`。
4. **不要**给 Node 项目绑定域名——域名入口归 HTML 站点统一管。

---

## 九、HTML 站点 + 路径反代 + SSL（图形界面）

1. 【网站】→【HTML项目】→【添加项目】：域名 `sb.djkz.top`；根目录 `/www/wwwroot/supplybridge/apps/web/dist`；纯静态；不建 FTP、不建数据库。
2. 站点设置 →【伪静态】：有 Vue 预设就选；没有就填一条：

```nginx
location / { try_files $uri $uri/ /index.html; }
```

（history 路由刷新不 404。不要套 WordPress 规则。）

3. 站点设置 →【反向代理】→【添加反向代理】：
   - 打开【高级功能】（代理目录字段需要它）；【开启缓存】保持关。
   - 代理名称 `supplybridge-api`；**代理目录 `/api`**；目标URL `http://127.0.0.1:3000`；发送域名 `$host`（若校验不让填变量就填 `sb.djkz.top`）。
   - 该规则只转 `/api` 前缀，后端全局前缀 `/api/v1` 原样保留，其余路径仍走静态。
4. 站点设置 →【SSL】：申请 Let's Encrypt 并部署，可开强制 HTTPS。完成后 `CORS_ORIGINS` 与最终访问来源一致（`https://sb.djkz.top`）。

---

## 十、首超管与验收

1. 终端（读根 `.env`）：`node --env-file=.env scripts/init-admin.mjs`（幂等，按提示设超管邮箱/密码）。
2. 验收顺序：
   1. Node 项目运行中、3000 监听；
   2. 浏览器 `https://sb.djkz.top/api/v1/health` 返回 200；
   3. `https://sb.djkz.top/login` 出登录页，刷新 `/login` 不 404；
   4. 超管登录 →【平台设置】建租户、配系统邮箱 SMTP（后台可配，无需改 `.env`）；
   5. PgSQL 配定时备份；Redis 保持本机监听。

---

## 十一、与现有 Docker 栈的关系

- 现 Docker 栈占 8080（nginx 容器），本方案 API 用 3000、站点用 80/443，**端口不冲突，可并存**。
- 域名 443 入口由宝塔站点接管后，流量走非 Docker 线；想完全切回 Docker 时，把站点反代目标改为 `http://127.0.0.1:8080` 即可，无需删站点。
- 两条线数据库各自独立（Docker 用容器内 PG，本方案用本机 PgSQL），数据不互通，切换前明确要用哪套数据。

---

## 附：本教程与旧版差异

- 不再要求安装"Node项目管理器"：新版面板【网站】原生 Node 项目页签（实测）。
- Redis 不再要求设密码：无密码 + 本机监听 + db 隔离，WP 零影响（实测共用现状）。
- 反代用站点级【反向代理】+高级功能代理目录，不手改整份 nginx 配置（实测表单）。
- 命令只保留 install / shared build / prisma generate / api build / web build / db:deploy / 条件性 GRANT / init-admin，其余全部图形界面。
# SupplyBridge 部署教程（大白话 · 宝塔 + Docker 版）

> 这份教程假设你用的是**装了宝塔面板的服务器**。全程照着点、照着抄就行。
> 整套系统会被 Docker 打包成几个"箱子"一起跑：数据库、缓存、后端、网页、大门（网关），你不用自己装任何一个。
> 跑起来后：浏览器访问你的域名 → 宝塔转给 Docker 的大门 → 看到控制台登录页。

---

## 第一步：安装宝塔面板（已装可跳过）

1. 买一台服务器（系统选 Ubuntu 22.04 或 Debian 12，配置 2核4G 起步）。
2. 用 SSH 工具连上服务器，执行宝塔官网（bt.cn）给出的安装命令，一路确认。
3. 装完记下它给你的**面板地址、账号、密码**，浏览器登录进去。
4. 第一次登录会让你装环境套件：**选 LNMP 里的 Nginx 就行**，MySQL/PHP 不用装（我们的数据库在 Docker 里）。

## 第二步：在宝塔里安装 Docker

1. 宝塔左侧「**Docker**」菜单（旧版本在「软件商店」里搜 Docker 安装）。
2. 第一次点进去会提示安装 Docker 服务，点**安装**，等它装完。
3. 装好后这个页面能看到「容器」「镜像」「编排」等标签，说明成功了。
4. 国内服务器建议配一下加速：Docker 页面 →「设置」→ 镜像加速，填一个可用的加速地址，保存重启。

## 第三步：把项目代码放到服务器

1. 宝塔「文件」菜单，进入 `/www/wwwroot/`，新建文件夹 `supplybridge`。
2. 把整个项目传上去（压缩包上传后解压，或用宝塔终端执行：）

```bash
cd /www/wwwroot && git clone https://github.com/kzgzs/SupplyBridge.git supplybridge
```

3. **注意**：必须是完整项目文件夹，不能只传一部分——打包时要用到里面的公共代码和依赖清单。

## 第四步：填密码和钥匙（最关键，别跳过）

1. 宝塔「文件」进入 `/www/wwwroot/supplybridge/deploy/`。
2. 把 `env.production.example` 复制一份，改名为 `.env`。
3. 双击编辑 `.env`，改这几处：

| 要改的行                     | 填什么                                                       | 大白话                          |
| ------------------------ | --------------------------------------------------------- | ---------------------------- |
| `POSTGRES_PASSWORD=`     | 一串长随机密码                                                   | 数据库的钥匙                       |
| `REDIS_PASSWORD=`        | 另一串长随机密码                                                  | 缓存的钥匙                        |
| `JWT_SECRET=`            | 至少 32 位随机字符串                                              | 登录凭证的防伪印章，泄露=别人能伪造登录         |
| `OAUTH_CREDENTIALS_KEY=` | 44 位随机串                                                   | 加密 1688 授权信息用                |
| `CORS_ORIGINS=`          | 控制台地址，如 `https://sb.你的域名.com`（没配域名先填 `http://服务器IP:8080`） | **必填**，缺失后端拒绝启动、容器反复重启       |
| `HTTP_PORT=80`           | **改成 8080**                                               | 宝塔自己占了 80，我们让到 8080，后面用域名转过来 |

4. 随机串怎么生成？宝塔「终端」里执行下面 4 条，**每条的输出各归各行**（每次输出都不一样，别复用同一串）：

```bash
openssl rand -hex 24        # 第1条 → 贴给 POSTGRES_PASSWORD
openssl rand -hex 24        # 第2条 → 贴给 REDIS_PASSWORD
openssl rand -hex 32        # 第3条 → 贴给 JWT_SECRET（64个字符，满足"至少32位"）
openssl rand -base64 32     # 第4条 → 贴给 OAUTH_CREDENTIALS_KEY（44个字符，格式固定别改）
```

注意：前两串是普通密码，长短随意但别太短；`JWT_SECRET` 必须 ≥32 字符；`OAUTH_CREDENTIALS_KEY` 必须是这种 base64 格式（44 字符、结尾通常是 `=`），格式不对后端会拒绝启动。

5. 1688 那三行（APP_KEY/APP_SECRET/REDIRECT_URI）**先留空也能跑**，只是采购走"模拟模式"（界面会明说）。等你在 1688 开放平台申请好再回来填。
6. 保存。**这个文件别发给任何人、别传到网上。**

## 第五步：打包并启动

宝塔「终端」，逐条执行：

```bash
cd /www/wwwroot/supplybridge
docker compose -f deploy/compose.production.yml --env-file deploy/.env up -d --build
```

- 意思是：按清单把几个箱子打包好、后台跑起来。
- **第一次要 5–15 分钟**（下载材料+打包），耐心等。
- 跑完后到宝塔「Docker → 容器」页面看：应有 5 个容器在运行，postgres/redis/api 显示 healthy（健康）。

## 第六步：给数据库建表（只做一次）

箱子跑起来了，但数据库还是空的，执行：

```bash
cd /www/wwwroot/supplybridge
docker compose -f deploy/compose.production.yml --env-file deploy/.env --profile migration run --rm migrate
```

看到 `All migrations have been successfully applied` 就成功。以后升级版本如果提示有新表，再跑一遍这条即可。

## 第七步：创建第一个超管账号

生产库是空的，**没有默认账号**（故意的，安全）。在项目目录执行：

```bash
cd /www/wwwroot/supplybridge
docker exec -i -e ADMIN_EMAIL=你的邮箱 -e ADMIN_PASSWORD='你的强密码至少10位' \
  supplybridge-api node --input-type=module - < scripts/init-admin.mjs
```

- 看到「完成：租户=… 超管=…」就建好了，这是全平台唯一的老大账号。
- 同一个邮箱重复执行不会重复建号，放心。

## 第八步：域名配置

1. **解析域名**：到你买域名的地方（阿里云/腾讯云等），加一条 A 记录：主机记录填 `sb`（或 @），值填服务器 IP。等几分钟生效。
2. **宝塔加站点**：「网站」→「添加站点」，域名填 `sb.你的域名.com`，PHP 版本选**纯静态**，不用建数据库。
3. **设置转发**：点这个站点的「设置」→「反向代理」→「添加反向代理」：
   - 代理名称：随便填，如 supplybridge
   - 目标 URL：`http://127.0.0.1:8080`
   - 发送域名：`$host`
   - 保存。
4. **上 HTTPS**（支付回调、1688 授权都要求）：站点「设置」→「SSL」→ Let's Encrypt 免费证书 → 申请 → 打开「强制 HTTPS」。
5. 回到第四步的 `.env`，把 `ALIBABA_1688_REDIRECT_URI` 填成 `https://sb.你的域名.com/api/v1/integrations/1688/callback`（现在没申请 1688 就先不管）。

## 第九步：打开网站验收

1. 浏览器访问 `https://sb.你的域名.com` → 应看到控制台登录页。
2. 用第七步的邮箱密码登录 → 进入后台。左侧「使用教程」页有每个功能怎么配的说明。
3. 再访问 `https://sb.你的域名.com/api/v1/health` → 返回一堆 ok 说明后端和数据库都活着。

## 第十步：日常维护（都在宝塔里点）

| 想干什么    | 怎么做                                                                                                                                             |
| ------- | ----------------------------------------------------------------------------------------------------------------------------------------------- |
| 看运行状态   | Docker → 容器，看是否都在运行、healthy                                                                                                                     |
| 看出错原因   | Docker → 容器 → 点对应容器的「日志」                                                                                                                        |
| 重启某个箱子  | 容器列表点「重启」                                                                                                                                       |
| 更新代码后生效 | 终端：`cd /www/wwwroot/supplybridge && git pull && docker compose -f deploy/compose.production.yml --env-file deploy/.env up -d --build`，如有新表再跑第六步 |
| 备份数据库   | 终端：`docker exec supplybridge-postgres pg_dump -U supplybridge supplybridge > /www/backup/sb-$(date +%F).sql`（建议宝塔「计划任务」每天自动跑）                   |
| 恢复数据库   | `docker exec -i supplybridge-postgres psql -U supplybridge supplybridge < 备份文件.sql`                                                             |

**红线**：不要用 `down -v`、不要在 Docker 页面删"存储卷"——**删卷=删库，数据没了**。停容器、删容器都不丢数据，只有删卷才丢。

## 常见问题（对照着修）

| 现象              | 大白话原因          | 怎么办                                        |
| --------------- | -------------- | ------------------------------------------ |
| 第五步报错端口被占       | 8080 也被别的程序用了  | `.env` 里 HTTP_PORT 换个数字如 8081，反代目标 URL 同步改 |
| 打包卡住不动          | 下载材料网速慢        | 第二步的镜像加速配一下再重试                             |
| api 一直不 healthy | 多半没建表或密码填错     | 先跑第六步；核对 `.env` 密码；看 api 容器日志              |
| 网页能开但登录转圈       | 转发没配好          | 检查第八步反代目标是不是 `http://127.0.0.1:8080`       |
| 打开域名是宝塔默认页      | 站点没绑定对域名       | 检查第八步站点域名和解析是否一致                           |
| 提示容器名冲突         | 这台机器还跑着另一套同名容器 | 一台机器只跑一套；先停掉旧的再启动                          |
| 登录说账号不存在        | 没做第七步          | 跑第七步建超管                                    |

## 安全提醒（三句话）

1. `.env` 里的钥匙全部用随机强密码，文件不外传。
2. 数据库和缓存不对公网开门（默认就没开，别手动加端口映射）。
3. 每天自动备份数据库，并且真的试过一次恢复。

> 不想用宝塔、干净服务器直接跑 Docker 的做法：本教程第二~七步完全一样，跳过宝塔相关点击操作，第八步换成你自己的 Nginx/证书即可。两种方式跑的是同一套代码，**同一台机器别同时跑两套连同一个库**。
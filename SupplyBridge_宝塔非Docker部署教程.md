# SupplyBridge 宝塔部署教程（大白话版）

这篇教程教你在宝塔面板上，用鼠标点一点，把 SupplyBridge 跑起来。全程大白话，一步一个动作。只有"装依赖、编译、建表"这几件事鼠标做不了，给你现成的命令，整段复制粘贴就行。

**开始前核对（你这台服务器已经具备）：**

- 宝塔里已装：Nginx、Redis、PostgreSQL管理器（在【数据库】→【PgSQL】里）、Node 环境（v26）。
- 安装包 `supplybridge-deploy-v20261207.zip` 已经上传到 `/www/wwwroot` 目录。
- 域名 `sb.djkz.top` 已解析到这台服务器。
- 服务器上还有别的 WordPress 网站共用 Redis——本教程**不会动它们**。

做完你会得到：打开 `https://sb.djkz.top` 就是管理后台登录页，超管能登录、能建租户。

---

## 第一步：用鼠标解压安装包

1. 点左边菜单【文件】，进入 `/www/wwwroot` 目录。
2. 在列表里找到 `supplybridge-deploy-v20261207.zip`。
3. 点它右边的【更多】→【解压】（有的版本是直接双击 zip 弹出解压框），解压到当前目录，点确定。
4. 解压完列表里会多出一个 `supplybridge` 文件夹，点进去能看到 `apps`、`prisma`、`package.json` 这些东西，就对了。

## 第二步：用鼠标建数据库

1. 点左边【数据库】→ 上方选【PgSQL】。
2. 点【数据库列表】。如果里面已经有 `supplybridge` 这个库，跳过本步，但要点【改密】看一眼/设一个你记得住的密码，**拿小本本记下来**，后面要填。
3. 如果没有：点【添加数据库】，数据库名填 `supplybridge`，用户名填 `supplybridge`，密码设一个强一点的（纯字母+数字最省事），访问权限选【本地服务器】，提交。
4. 列表里这个库的【权限】弹窗里，"访问权限"保持【本地服务器】，别改成所有人。

## 第三步：Redis 不要设密码（重要，看完再动）

你服务器上几个 WordPress 都在用这个 Redis，且没设密码。**我们也不设密码**，这样 WP 一个都不用改。安全靠两条：

1. 软件商店里打开 Redis →【配置文件】，找到 `bind` 那一行，确认是 `bind 127.0.0.1`（意思是"只许本机自己连"）。宝塔默认就是这样；如果看到 `0.0.0.0`，改成 `127.0.0.1`，点【保存】再点【重载配置】。
2. 云服务商的安全组（防火墙）不要放行 6379 端口。

那 SupplyBridge 和 WP 会不会抢数据？不会。Redis 像一排带编号的抽屉，WP 用 0 号抽屉，我们让 SupplyBridge 用 5 号抽屉——后面填配置时写 `redis://127.0.0.1:6379/5`，末尾那个 `/5` 就是抽屉编号，各用各的，互不相碰。

## 第四步：粘贴一段命令（装依赖+编译，鼠标做不了的部分）

1. 还是在【文件】页，点工具栏上的【终端】按钮，会弹出一个黑色命令行窗口。
2. 把下面整段复制，粘贴进去，回车。等它跑完（几分钟，屏幕刷很多字是正常的）：

```bash
cd /www/wwwroot/supplybridge
pnpm install --registry=https://registry.npmmirror.com
pnpm --filter @supplybridge/shared build
pnpm exec prisma generate
pnpm --filter @supplybridge/api build
pnpm --filter @supplybridge/web build
```

这段话在干嘛（大白话）：进项目目录 → 下载项目要的零件（走国内镜像，快）→ 把三个部分分别编译成能运行的成品。

3. 怎么算成功：最后不报红色 error；去【文件】里看 `apps/api/dist/main.js` 和 `apps/web/dist/index.html` 这两个文件存在，就成功了。

## 第五步：用鼠标填配置文件 .env

1. 【文件】进入 `/www/wwwroot/supplybridge`。
2. 找到 `.env.example`，复制一份改名叫 `.env`（右键/更多里有复制、重命名；或者点【新建文件】取名 `.env` 也行）。
3. 双击 `.env` 打开编辑框，把下面内容贴进去，**只改两处**：数据库密码换成第二步记的那个；其余照抄。保存。

```dotenv
NODE_ENV=production
API_PORT=3000
DATABASE_URL=postgresql://supplybridge:这里换成你的数据库密码@127.0.0.1:5432/supplybridge?schema=public
REDIS_URL=redis://127.0.0.1:6379/5
JWT_SECRET=Sb20261207xK9mQ2vR7tW4yZ8aB3cD6eF1
OAUTH_CREDENTIALS_KEY=MDEyMzQ1Njc4OWFiY2RlZjAxMjM0NTY3ODlhYmNkZWY=
CORS_ORIGINS=https://sb.djkz.top
ALIBABA_1688_REDIRECT_URI=https://sb.djkz.top/api/v1/integrations/1688/callback
```

每行干嘛的：运行模式=正式；后端端口=3000；数据库地址（带密码）；Redis 地址（5 号抽屉）；登录令牌钥匙（一串乱码就行，32 位以上）；加密钥匙（照抄或换一串）；允许访问的网址；1688 回调地址。

**两个最容易踩的坑：**

- `CORS_ORIGINS` 末尾**不要加斜杠**！写成 `https://sb.djkz.top/` 后端会拒绝启动（之前踩过）。
- 数据库密码里别带 `@ : / #` 这类符号，纯字母数字最稳。

## 第六步：粘贴一行命令（建表）

终端里粘贴这一行，回车：

```bash
cd /www/wwwroot/supplybridge && pnpm db:deploy
```

这是把数据库的表格结构建好。看到一串 `Applied` 或"no pending migrations"就成功。

万一报 `permission denied for schema public`（权限不够），再粘贴这一行修一下（会要你输入 postgres 管理员密码，在 PgSQL 页【Postgres密码】按钮那里看/设）：

```bash
psql -U postgres -d supplybridge -c "GRANT USAGE, CREATE ON SCHEMA public TO supplybridge;"
```

然后重跑上面那行 `pnpm db:deploy`。**任何时候都不要点/跑带 reset 字样的命令**，那会清库。

## 第七步：用鼠标把后端挂成 Node 项目

1. 点左边【网站】→ 上方页签点【Node项目】→ 点【添加项目】。
2. 表单这样填：
   - 项目目录：`/www/wwwroot/supplybridge/apps/api`
   - 项目名称：`supplybridge-api`
   - 启动选项：选【自定义启动命令】，填 `node dist/main.js`
   - Node版本：选 v26（列表里那个）
   - 包管理器：pnpm
   - 【不安装node_module】：**打开**（第四步已经装好了，别让它重复装）
   - 点"查看更多配置"：运行用户 `www`，项目端口 `3000`
3. 点确定。列表里出现这个项目后，点它的【设置】→【环境变量】，把第五步 `.env` 里那 8 行**原样再填一遍**（后端运行时只认这里填的，不认 .env 文件），保存。
4. 回到列表，点启动，状态变"运行中"、有 PID 数字就对了。起不来就点【项目日志】看红字，对照下面"常见坑"。

## 第八步：用鼠标建网站（前端页面）

1. 【网站】→ 上方页签【HTML项目】→【添加项目】。
2. 域名填 `sb.djkz.top`；根目录填 `/www/wwwroot/supplybridge/apps/web/dist`；纯静态；**不创建 FTP、不创建数据库**。提交。

## 第九步：让刷新不 404（伪静态）

1. 在网站列表找到 `sb.djkz.top`，点【设置】。
2. 左边点【伪静态】，把框里内容换成下面这三行，保存：

```nginx
location / {
    try_files $uri $uri/ /index.html;
}
```

意思：找不到文件时都交回给首页处理，这样登录页刷新不会 404。

## 第十步：把 /api 接给后端（反向代理）

1. 还是这个网站的【设置】→ 左边【反向代理】→【添加反向代理】。
2. 先把【高级功能】开关打开（不开看不到"代理目录"）。【开启缓存】保持关。
3. 填：
   - 代理名称：`supplybridge-api`
   - 代理目录：`/api`
   - 目标URL：`http://127.0.0.1:3000`
   - 发送域名：`sb.djkz.top`
4. 提交。意思是：网址里带 `/api` 开头的请求，转给本机 3000 端口的后端；其余请求走网页文件。

## 第十一步：装小锁（SSL 证书）

1. 网站【设置】→【SSL】→ 选 Let's Encrypt → 勾选 `sb.djkz.top` → 申请/部署。
2. 部署成功后可打开【强制HTTPS】。以后就用 `https://sb.djkz.top` 访问。

## 第十二步：粘贴一行命令（建超管账号）

终端里粘贴：

```bash
cd /www/wwwroot/supplybridge && node --env-file=.env scripts/init-admin.mjs
```

按提示设置超管邮箱和密码（记牢）。这命令重复跑不会建出第二个，放心。

## 第十三步：打开网址验收

1. 浏览器开 `https://sb.djkz.top` → 应看到登录页；刷新一下不 404。
2. 开 `https://sb.djkz.top/api/v1/health` → 应返回一段带 ok 的文字。
3. 用超管登录 → 进【平台设置】：可以建租户、可以配"系统邮箱"（填你的 SMTP 发件邮箱，租户验证邮箱就靠它，不用改任何文件）。
4. 回 PgSQL 给 `supplybridge` 库配个定时备份（【备份】按钮），完事。

---

## 常见坑（大白话对照表）

- **Node 项目起不来，日志说 CORS 非法**：.env 或环境变量里 `CORS_ORIGINS` 末尾多了斜杠，去掉，重启项目。
- **添加 Node 项目时报"指定项目目录不存在"**：第一步没解压或解压错了位置，回【文件】确认 `apps/api` 在 `/www/wwwroot/supplybridge` 下面。
- **网页 502**：后端没在运行。去【Node项目】看状态，点启动；再看端口是不是 3000、反代目标是不是 `http://127.0.0.1:3000`。
- **登录页刷新 404**：第九步伪静态没保存。
- **担心影响 WordPress**：本教程没改 Redis 密码、没动别的站点任何设置；Redis 用 5 号抽屉隔离，WP 照旧。
- **想清库重来**：别。带 reset 的命令一律不跑。

## 和 Docker 版的关系

这台服务器之前用 Docker 跑过一套（占 8080 端口）。本教程这套用 3000 端口 + 网站 80/443，**互不冲突**。域名现在归宝塔网站管，走的是本教程这套；哪天想切回 Docker，把第十步反代的目标URL改成 `http://127.0.0.1:8080` 即可，其它不用动。两套的数据库各自独立，数据不互通，用哪套心里有数就行。
# SupplyBridge 宝塔部署步骤（大白话版）

域名 sb.djkz.top 已解析。照着点，做完就能用。

## 第一步：建文件夹、上传、解压（全鼠标）

1. 【文件】→ 进入 `/www/wwwroot`。
2. 点【新建文件夹】，名字 `supplybridge`。
3. 进入 `supplybridge`，点【上传/下载】→【上传文件】，把 `supplybridge-deploy-v20261207.zip` 传上去。
4. 传完后在列表里点这个 zip 右边的【更多】→【解压】→ 解压到当前目录 → 确定。
5. 列表里出现 `apps`、`prisma`、`package.json` 就对了。zip 可删可留。

## 第二步：数据库（全鼠标）

1. 【数据库】→【PgSQL】→【数据库列表】。
2. 已有 `supplybridge` 库：点【改密】设一个纯字母数字的密码，记下来。
3. 没有：点【添加数据库】，库名 `supplybridge`、用户名 `supplybridge`、密码同上、访问权限【本地服务器】，提交。

## 第三步：Redis（全鼠标，不设密码）

1. 软件商店 → Redis →【配置文件】：确认 `bind 127.0.0.1`；是 `0.0.0.0` 就改成 `127.0.0.1`，【保存】→【重载配置】。
2. 不设密码（WordPress 共用，不动它们）。安全组不放行 6379。
3. 本项目用 5 号库隔离：后面 .env 里写 `redis://127.0.0.1:6379/5`，WP 不受影响。

## 第四步：编辑 .env（全鼠标）

1. 【文件】→ `/www/wwwroot/supplybridge`。
2. 把 `.env.example` 复制一份改名 `.env`（或【新建文件】取名 `.env`）。
3. 双击打开，贴入下面内容，只改数据库密码那一处，保存：

```dotenv
NODE_ENV=production
API_PORT=3000
DATABASE_URL=postgresql://supplybridge:你的数据库密码@127.0.0.1:5432/supplybridge?schema=public
REDIS_URL=redis://127.0.0.1:6379/5
JWT_SECRET=Sb20261207xK9mQ2vR7tW4yZ8aB3cD6eF1
OAUTH_CREDENTIALS_KEY=MDEyMzQ1Njc4OWFiY2RlZjAxMjM0NTY3ODlhYmNkZWY=
CORS_ORIGINS=https://sb.djkz.top
ALIBABA_1688_REDIRECT_URI=https://sb.djkz.top/api/v1/integrations/1688/callback
```

注意：`CORS_ORIGINS` 末尾不带斜杠。

## 第五步：装依赖+编译（终端粘贴这一段）

【文件】页点【终端】，粘贴回车，等几分钟：

```bash
cd /www/wwwroot/supplybridge
pnpm install --registry=https://registry.npmmirror.com
pnpm --filter @supplybridge/shared build
pnpm exec prisma generate
pnpm --filter @supplybridge/api build
pnpm --filter @supplybridge/web build
```

成功标志：【文件】里能看到 `apps/api/dist/main.js` 和 `apps/web/dist/index.html`。

## 第六步：迁移建表（终端粘贴一行）

```bash
cd /www/wwwroot/supplybridge && pnpm db:deploy
```

看到 Applied 或 no pending migrations 即成功。若报 permission denied for schema public，粘贴这行后再重跑上面那行：

```bash
psql -U postgres -d supplybridge -c "GRANT USAGE, CREATE ON SCHEMA public TO supplybridge;"
```

不要跑任何带 reset 的命令。

## 第七步：挂 Node 项目（全鼠标）

1. 【网站】→【Node项目】→【添加项目】。
2. 填：
   - 项目目录：`/www/wwwroot/supplybridge/apps/api`
   - 项目名称：`supplybridge-api`
   - 启动选项：【自定义启动命令】→ `node dist/main.js`
   - Node版本：v26；包管理器：pnpm
   - 【不安装node_module】：打开
   - 更多配置：运行用户 `www`，项目端口 `3000`
3. 确定后点该项目【设置】→【环境变量】，把第四步那 8 行原样填进去，保存。
4. 启动，状态"运行中"即成。

## 第八步：建网站（全鼠标）

1. 【网站】→【HTML项目】→【添加项目】。
2. 域名 `sb.djkz.top`；根目录 `/www/wwwroot/supplybridge/apps/web/dist`；纯静态；不建 FTP、不建数据库。提交。

## 第九步：伪静态+转发（网站设置里贴一段）

HTML 项目没有"反向代理"按钮，转发规则和伪静态一起写在这里，效果一样。

sb.djkz.top【设置】→【伪静态】，内容换成：

```nginx
location / {
    try_files $uri $uri/ /index.html;
}
location /api/ {
    proxy_pass http://127.0.0.1:3000;
    proxy_set_header Host $host;
    proxy_set_header X-Real-IP $remote_addr;
    proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
    proxy_set_header X-Forwarded-Proto $scheme;
}
```

保存。上半段管刷新不 404，下半段把 /api 开头的请求转给本机 3000 端口的后端。

## 第十步：SSL（看两处）

1. 第一处（必做）：sb.djkz.top【设置】→【SSL】→ Let's Encrypt → 勾选域名 → 申请 → 部署 → 开【强制HTTPS】。
2. 第二处（视情况）：转发规则按第九步写在伪静态里，证书只申请第一处这一处；内网目标 `http://127.0.0.1:3000` 本身不用证书。只有将来另建独立反代站点时，才需要在那个站点再申请一次。

## 第十一步：建超管（终端粘贴一行）

把邮箱和密码换成你自己的（密码至少 10 位），粘贴回车：

```bash
cd /www/wwwroot/supplybridge && ADMIN_EMAIL=你的邮箱@example.com ADMIN_PASSWORD='换成至少10位强密码' node --env-file=.env scripts/init-admin.mjs
```

看到"完成：租户=… 超管=…"即成功。重复跑不会建第二个。

## 第十二步：验收

1. 打开 `https://sb.djkz.top`：出登录页，刷新不 404。
2. 打开 `https://sb.djkz.top/api/v1/health`：返回 ok。
3. 超管登录 →【平台设置】建租户、配系统邮箱（SMTP 在后台填，不改文件）。
4. 【PgSQL】给 supplybridge 库配定时备份。
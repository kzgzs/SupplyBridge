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
chattr -i apps/web/dist/.user.ini 2>/dev/null; rm -f apps/web/dist/.user.ini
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

## 第十三步：备份迁移（将来换服务器照这个做）

先弄明白一件事：**代码不用备份**（GitHub 上永远有最新的），真正值钱、丢了找不回来的只有两样——**数据库**和 **.env 文件**。Redis 里只是缓存和排队任务，不用搬，新服务器装好它自己会重新生成。

### 一、旧服务器上：把两样东西拿到手（全鼠标）

1. 备份数据库：【数据库】→【PgSQL】→ supplybridge 那行点【备份】→ 备好后点【下载】，得到一个备份文件，存到自己电脑。
2. 下载 .env：【文件】→ `/www/wwwroot/supplybridge` → 勾选 `.env` → 【下载】，也存到自己电脑。
3. 顺手把整个 `supplybridge` 文件夹【压缩】一份下载留底（可选，图个安心）。

### 二、新服务器上：照本教程从头装一遍

1. 装宝塔面板，软件商店装好：PgSQL、Redis、Node 版本管理器（含 pnpm）——和第一次部署一样。
2. 按第二、三步建库、设 Redis。
3. 按第一步上传代码 zip 解压（zip 从 GitHub 下载，见第十四步）。
4. 把旧服务器下载的 `.env` 上传到 `/www/wwwroot/supplybridge`，双击打开，**只改数据库密码**为新库的密码，保存。
5. 【数据库】→【PgSQL】→ supplybridge 那行点【导入】→ 选刚才下载的数据库备份文件 → 导入。这样老用户、老订单、老配置全回来了。
6. 按第五步装依赖+编译（终端）。
7. 按第六步跑一次迁移（终端）：导入的是完整库，一般显示 no pending migrations，正常。
8. 按第七、八、九步挂 Node 项目、建网站、贴伪静态。
9. **域名换指向**：到域名解析处，把 sb.djkz.top 的 A 记录从旧服务器 IP 改成新服务器 IP。等几分钟生效后，按第十步在新服务器重新申请 SSL 证书（域名指向新机器了才申请得下来）。
10. 按第十二步验收：登录页正常、health 返回 ok、老账号能登录、老数据都在。

### 三、收尾

- 新服务器稳定跑一两天后，旧服务器再停机/退掉，别急着删。
- 超管不用重建（在数据库里，跟着备份过来了）。
- 以后每月点一次数据库【备份】+【下载】存自己电脑，双保险。

## 第十四步：升级（本地改了代码，怎么更新到服务器）

流程一句话：**本地改好、自测通过 → 提交 GitHub → 下载 zip → 上传解压覆盖 → 重新编译 → 重启**。没自测通过的改动别提交、别上服务器。

### 一、拿新代码（浏览器鼠标）

1. 打开 https://github.com/kzgzs/SupplyBridge → 绿色【Code】按钮 →【Download ZIP】，得到 `SupplyBridge-main.zip`。

### 二、升级前先留后路（宝塔鼠标，两分钟）

1. 【数据库】→【PgSQL】→ supplybridge 点【备份】（升级万一要回滚，靠它）。
2. 【文件】→ `/www/wwwroot` → 勾选 `supplybridge` 文件夹 →【压缩】，留一份升级前的完整包。

### 三、上传覆盖（全鼠标，重点看两条注意）

1. 【文件】→ 进入 `/www/wwwroot/supplybridge` →【上传/下载】把 `SupplyBridge-main.zip` 传上来 → 【解压】到当前目录。
2. GitHub 的 zip 解压出来会多一层文件夹 `SupplyBridge-main`。进入它，【全选】里面的内容 →【剪切】→ 回到上一级 `/www/wwwroot/supplybridge` →【粘贴】→ 提示同名文件时选【覆盖】。完事把空的 `SupplyBridge-main` 文件夹和 zip 删掉。
3. **注意一：别把整个 supplybridge 文件夹删了重装**——你的 `.env` 在里面，删了就丢了。GitHub 的 zip 里**没有** `.env`（密钥不入库），所以解压覆盖**不会动它**，放心覆盖。
4. **注意二：覆盖只会"新增和替换"，不会删除旧文件**。正常情况下没影响；哪天升级说明里写了"删除了某些文件"，再手动删那几个就行。

### 四、重新编译+迁移（终端粘贴，和第五、六步一样）

```bash
cd /www/wwwroot/supplybridge
pnpm install --registry=https://registry.npmmirror.com
pnpm --filter @supplybridge/shared build
pnpm exec prisma generate
pnpm --filter @supplybridge/api build
chattr -i apps/web/dist/.user.ini 2>/dev/null; rm -f apps/web/dist/.user.ini
pnpm --filter @supplybridge/web build
pnpm db:deploy
```

说明：就算这次只改了一两个文件，也整段照跑，几分钟的事，不会出错。`pnpm db:deploy` 有新表就建、没有就显示 no pending migrations，都正常。**依旧不碰任何带 reset 的命令。**

### 五、重启+验收（鼠标）

1. 【网站】→【Node项目】→ supplybridge-api 点【重启】。前端是静态文件，编译完即生效，不用重启。
2. 浏览器打开 `https://sb.djkz.top/api/v1/health` 返回 ok，再登录点两下新功能，好了。
3. 浏览器若看着还是旧页面，按 Ctrl+F5 强刷新一次（浏览器缓存）。

### 六、万一升级坏了：回滚（鼠标+一行终端）

1. 【Node项目】先【停止】。
2. 【文件】把现在的 `supplybridge` 改名成 `supplybridge-bad`，把升级前压缩的那份解压回来。
3. 数据库若被新迁移动过：【PgSQL】→【导入】升级前那次备份。
4. 【Node项目】把目录指回恢复的文件夹，【启动】，验收。然后再慢慢排查问题，服务器先恢复正常用。
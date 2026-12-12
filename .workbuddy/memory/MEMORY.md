# 项目约定

- 根目录部署包 `supplybridge-deploy-*.zip` 永远不要提交到 GitHub（已加入 .gitignore，2026-12-11 用户明确要求）；本地打包可以，但不 git add。
- `plugins/woocommerce-supplybridge.zip` 是给 WordPress 站上传用的插件包，可以提交。
- 每次提交都推送到 GitHub（origin main），功能提交需升 version.ts 版本号。

# Prisma 数据库层

- `schema.prisma`：18 张业务表模型、枚举、唯一约束与索引（第 1 步）
- `migrations/`：Prisma 迁移文件
- `seed.ts`：本地开发种子（平台管理员、双租户、商品映射、拆单示例）

连接串读取根目录 `.env` 的 `DATABASE_URL`。

## 命令

```bash
pnpm db:migrate   # 生成并应用迁移（开发）
pnpm db:deploy    # 仅应用迁移（生产）
pnpm db:generate  # 生成 Prisma Client
pnpm db:seed      # 写入种子
pnpm db:reset     # 重置并重跑迁移+种子
pnpm db:studio    # 图形化查看
```

关系与约束说明见 `docs/database.md`。

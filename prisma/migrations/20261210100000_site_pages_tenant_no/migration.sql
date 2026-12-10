-- 租户对外纯数字ID（自增唯一）；内部主键仍为 UUID
ALTER TABLE "tenants" ADD COLUMN "tenant_no" SERIAL NOT NULL;
CREATE UNIQUE INDEX "tenants_tenant_no_key" ON "tenants"("tenant_no");

-- 官网 CMS 页面（导航菜单 + 富文本内容 + 发布开关）
CREATE TABLE "site_pages" (
    "id" UUID NOT NULL,
    "slug" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "nav_label" TEXT NOT NULL,
    "nav_order" INTEGER NOT NULL DEFAULT 0,
    "published" BOOLEAN NOT NULL DEFAULT false,
    "content_html" TEXT NOT NULL DEFAULT '',
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "site_pages_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "site_pages_slug_key" ON "site_pages"("slug");
-- 官网页面：留言页类型/接收邮箱/父子菜单；留言表
ALTER TABLE "site_pages" ADD COLUMN "kind" TEXT NOT NULL DEFAULT 'CONTENT';
ALTER TABLE "site_pages" ADD COLUMN "guestbook_email" TEXT;
ALTER TABLE "site_pages" ADD COLUMN "parent_id" UUID;
ALTER TABLE "site_pages" ADD CONSTRAINT "site_pages_parent_id_fkey" FOREIGN KEY ("parent_id") REFERENCES "site_pages"("id") ON DELETE CASCADE ON UPDATE CASCADE;
CREATE INDEX "site_pages_parent_id_idx" ON "site_pages"("parent_id");

CREATE TABLE "site_messages" (
    "id" UUID NOT NULL,
    "page_id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "contact" TEXT NOT NULL,
    "content" TEXT NOT NULL,
    "mailed" BOOLEAN NOT NULL DEFAULT false,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "site_messages_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "site_messages_page_id_idx" ON "site_messages"("page_id");
ALTER TABLE "site_messages" ADD CONSTRAINT "site_messages_page_id_fkey" FOREIGN KEY ("page_id") REFERENCES "site_pages"("id") ON DELETE CASCADE ON UPDATE CASCADE;
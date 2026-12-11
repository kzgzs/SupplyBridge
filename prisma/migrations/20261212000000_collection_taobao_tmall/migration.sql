-- 第九十六阶段：商品采集（淘宝/天猫链接解析 → 发布到商城）
ALTER TYPE "Platform" ADD VALUE IF NOT EXISTS 'TMALL';

CREATE TYPE "CollectionSource" AS ENUM ('TAOBAO', 'TMALL');
CREATE TYPE "CollectionStatus" AS ENUM ('PENDING', 'PARSING', 'READY', 'PUBLISHED', 'FAILED');

CREATE TABLE "collected_products" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "source" "CollectionSource" NOT NULL,
    "source_url" TEXT NOT NULL,
    "external_id" TEXT,
    "title" TEXT NOT NULL,
    "description" TEXT,
    "image_urls" JSONB NOT NULL DEFAULT '[]',
    "status" "CollectionStatus" NOT NULL DEFAULT 'PENDING',
    "error" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "collected_products_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "collected_products_tenant_id_source_url_key" ON "collected_products"("tenant_id", "source_url");
CREATE INDEX "collected_products_tenant_id_status_idx" ON "collected_products"("tenant_id", "status");
ALTER TABLE "collected_products" ADD CONSTRAINT "collected_products_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE "collected_skus" (
    "id" UUID NOT NULL,
    "product_id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "image_url" TEXT,
    "source_price" DECIMAL(14,4) NOT NULL,
    "retail_price" DECIMAL(14,4) NOT NULL,
    "stock" INTEGER NOT NULL DEFAULT 0,
    CONSTRAINT "collected_skus_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "collected_skus_product_id_idx" ON "collected_skus"("product_id");
ALTER TABLE "collected_skus" ADD CONSTRAINT "collected_skus_product_id_fkey" FOREIGN KEY ("product_id") REFERENCES "collected_products"("id") ON DELETE CASCADE ON UPDATE CASCADE;

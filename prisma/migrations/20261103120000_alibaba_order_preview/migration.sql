-- REBUILT (Route B). Basis: DDL diff between an intact-migrations-only replay database and the
-- live phase-83 database (objects originally created by this migration). Original blob unrecoverable.
-- Verified by: full 19-migration replay into an empty database == live schema (prisma migrate diff empty).

-- CreateEnum
CREATE TYPE "AlibabaOrderPreviewStatus" AS ENUM ('SUCCESS', 'FAILED', 'EXPIRED');

-- CreateEnum
CREATE TYPE "AlibabaPurchaseMode" AS ENUM ('GENERAL', 'FENXIAO');

-- CreateTable
CREATE TABLE "alibaba_order_previews" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "supplier_id" UUID NOT NULL,
    "purchase_order_id" UUID,
    "product_mapping_id" UUID,
    "mode" "AlibabaPurchaseMode" NOT NULL,
    "status" "AlibabaOrderPreviewStatus" NOT NULL DEFAULT 'SUCCESS',
    "source" TEXT NOT NULL,
    "currency" TEXT NOT NULL DEFAULT 'CNY',
    "unit_price" DECIMAL(14,4),
    "quantity" INTEGER NOT NULL,
    "items_amount" DECIMAL(14,4),
    "freight_amount" DECIMAL(14,4),
    "discount_amount" DECIMAL(14,4),
    "total_amount" DECIMAL(14,4),
    "request_snapshot" JSONB NOT NULL,
    "result_snapshot" JSONB,
    "context_hash" TEXT NOT NULL,
    "error_code" TEXT,
    "error_message" TEXT,
    "previewed_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expires_at" TIMESTAMP(3) NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "alibaba_order_previews_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "alibaba_order_previews_tenant_purchase_order_idx" ON "alibaba_order_previews"("tenant_id", "purchase_order_id");

-- CreateIndex
CREATE INDEX "alibaba_order_previews_tenant_status_expires_idx" ON "alibaba_order_previews"("tenant_id", "status", "expires_at");

-- CreateIndex
CREATE INDEX "alibaba_order_previews_tenant_supplier_idx" ON "alibaba_order_previews"("tenant_id", "supplier_id");

-- AddForeignKey
ALTER TABLE "alibaba_order_previews" ADD CONSTRAINT "alibaba_order_previews_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- REBUILT (Route B) from `prisma migrate diff` (live phase-48 DB -> original phase-83 schema
-- recovered from the acceptance image). Scope: webhook replay protection (nonce store +
-- request hash + order event watermark) plus uniqueness / index-naming hardening.
-- Verified by: post-deploy `prisma migrate diff` == empty.

-- AlterTable
ALTER TABLE "orders" ADD COLUMN     "last_event_modified_at" TIMESTAMP(3);

-- AlterTable
ALTER TABLE "webhook_events" ADD COLUMN     "request_hash" TEXT;

-- CreateTable
CREATE TABLE "webhook_nonces" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "store_id" UUID NOT NULL,
    "nonce" TEXT NOT NULL,
    "event_id" TEXT,
    "expires_at" TIMESTAMP(3) NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "webhook_nonces_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "webhook_nonces_store_id_expires_at_idx" ON "webhook_nonces"("store_id", "expires_at");

-- CreateIndex
CREATE INDEX "webhook_nonces_tenant_id_idx" ON "webhook_nonces"("tenant_id");

-- CreateIndex
CREATE UNIQUE INDEX "webhook_nonces_store_id_nonce_key" ON "webhook_nonces"("store_id", "nonce");

-- AddForeignKey
ALTER TABLE "webhook_nonces" ADD CONSTRAINT "webhook_nonces_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "webhook_nonces" ADD CONSTRAINT "webhook_nonces_store_id_fkey" FOREIGN KEY ("store_id") REFERENCES "stores"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- RenameIndex
ALTER INDEX "inventory_reservations_order_item_supplier_purchase_key" RENAME TO "inventory_reservations_order_item_id_supplier_product_id_pu_key";

-- RenameIndex
ALTER INDEX "product_mappings_tenant_external_spec_idx" RENAME TO "product_mappings_tenant_id_external_spec_id_idx";


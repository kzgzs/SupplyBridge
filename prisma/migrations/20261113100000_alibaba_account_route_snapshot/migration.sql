-- REBUILT (Route B) from `prisma migrate diff` between the phase-48 live database and the
-- original phase-83 schema recovered from the acceptance image (.prisma/client/schema.prisma).
-- Scope: 1688 account routing snapshot columns + index naming normalization.
-- Verified by: post-deploy `prisma migrate diff --from-url <db> --to-schema-datamodel` == empty.

-- AlterTable
ALTER TABLE "integration_accounts" ADD COLUMN     "shared_across_stores" BOOLEAN NOT NULL DEFAULT false;

-- AlterTable
ALTER TABLE "alibaba_order_previews" ADD COLUMN     "integration_account_id" UUID,
ADD COLUMN     "routed_store_id" UUID,
ALTER COLUMN "id" DROP DEFAULT,
ALTER COLUMN "updated_at" DROP DEFAULT;

-- AlterTable
ALTER TABLE "alibaba_purchase_attempts" ADD COLUMN     "integration_account_id" UUID,
ADD COLUMN     "routed_store_id" UUID,
ALTER COLUMN "id" DROP DEFAULT,
ALTER COLUMN "updated_at" DROP DEFAULT;

-- DropForeignKey
ALTER TABLE "alibaba_order_previews" DROP CONSTRAINT "alibaba_order_previews_tenant_id_fkey";

-- DropForeignKey
ALTER TABLE "alibaba_purchase_attempts" DROP CONSTRAINT "alibaba_purchase_attempts_purchase_order_id_fkey";

-- DropForeignKey
ALTER TABLE "alibaba_purchase_attempts" DROP CONSTRAINT "alibaba_purchase_attempts_tenant_id_fkey";

-- CreateIndex
CREATE INDEX "alibaba_order_previews_tenant_id_integration_account_id_idx" ON "alibaba_order_previews"("tenant_id", "integration_account_id");

-- CreateIndex
CREATE INDEX "alibaba_purchase_attempts_tenant_id_integration_account_id_idx" ON "alibaba_purchase_attempts"("tenant_id", "integration_account_id");

-- AddForeignKey
ALTER TABLE "alibaba_order_previews" ADD CONSTRAINT "alibaba_order_previews_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "alibaba_purchase_attempts" ADD CONSTRAINT "alibaba_purchase_attempts_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "alibaba_purchase_attempts" ADD CONSTRAINT "alibaba_purchase_attempts_purchase_order_id_fkey" FOREIGN KEY ("purchase_order_id") REFERENCES "purchase_orders"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- RenameIndex
ALTER INDEX "alibaba_order_previews_tenant_purchase_order_idx" RENAME TO "alibaba_order_previews_tenant_id_purchase_order_id_idx";

-- RenameIndex
ALTER INDEX "alibaba_order_previews_tenant_status_expires_idx" RENAME TO "alibaba_order_previews_tenant_id_status_expires_at_idx";

-- RenameIndex
ALTER INDEX "alibaba_order_previews_tenant_supplier_idx" RENAME TO "alibaba_order_previews_tenant_id_supplier_id_idx";

-- RenameIndex
ALTER INDEX "alibaba_purchase_attempts_tenant_status_idx" RENAME TO "alibaba_purchase_attempts_tenant_id_status_idx";

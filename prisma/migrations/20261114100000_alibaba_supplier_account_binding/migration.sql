-- REBUILT (Route B) from `prisma migrate diff` (live phase-48 DB -> original phase-83 schema
-- recovered from the acceptance image). Scope: supplier<->store<->integration account binding.
-- Verified by: post-deploy `prisma migrate diff` == empty.

-- CreateTable
CREATE TABLE "alibaba_supplier_account_bindings" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "supplier_id" UUID NOT NULL,
    "store_id" UUID NOT NULL,
    "integration_account_id" UUID NOT NULL,
    "created_by" UUID,
    "updated_by" UUID,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "alibaba_supplier_account_bindings_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "alibaba_supplier_account_bindings_tenant_id_integration_acc_idx" ON "alibaba_supplier_account_bindings"("tenant_id", "integration_account_id");

-- CreateIndex
CREATE UNIQUE INDEX "alibaba_supplier_account_bindings_tenant_id_supplier_id_sto_key" ON "alibaba_supplier_account_bindings"("tenant_id", "supplier_id", "store_id");

-- AddForeignKey
ALTER TABLE "alibaba_supplier_account_bindings" ADD CONSTRAINT "alibaba_supplier_account_bindings_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "alibaba_supplier_account_bindings" ADD CONSTRAINT "alibaba_supplier_account_bindings_supplier_id_fkey" FOREIGN KEY ("supplier_id") REFERENCES "suppliers"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "alibaba_supplier_account_bindings" ADD CONSTRAINT "alibaba_supplier_account_bindings_store_id_fkey" FOREIGN KEY ("store_id") REFERENCES "stores"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "alibaba_supplier_account_bindings" ADD CONSTRAINT "alibaba_supplier_account_bindings_integration_account_id_fkey" FOREIGN KEY ("integration_account_id") REFERENCES "integration_accounts"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

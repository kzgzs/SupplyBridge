ALTER TABLE "product_mappings"
  ADD COLUMN "external_spec_id" TEXT,
  ADD COLUMN "external_sku_id" TEXT,
  ADD COLUMN "external_sku_attributes" JSONB;

CREATE INDEX "product_mappings_tenant_external_spec_idx"
  ON "product_mappings" ("tenant_id", "external_spec_id");

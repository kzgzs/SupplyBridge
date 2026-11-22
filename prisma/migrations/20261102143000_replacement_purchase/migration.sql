-- REBUILT (Route B). Basis: DDL diff between an intact-migrations-only replay database and the
-- live phase-83 database (objects originally created by this migration). Original blob unrecoverable.
-- Verified by: full 19-migration replay into an empty database == live schema (prisma migrate diff empty).

-- DropIndex
DROP INDEX "purchase_orders_order_id_supplier_id_key";

-- AlterTable
ALTER TABLE "purchase_orders" ADD COLUMN "is_replacement" BOOLEAN NOT NULL DEFAULT false;

-- CreateIndex
CREATE UNIQUE INDEX "purchase_orders_order_id_supplier_id_after_sales_case_id_key" ON "purchase_orders"("order_id", "supplier_id", "after_sales_case_id");

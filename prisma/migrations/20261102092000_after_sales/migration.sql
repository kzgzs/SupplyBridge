-- REBUILT (Route B). Basis: DDL diff between an intact-migrations-only replay database and the
-- live phase-83 database (objects originally created by this migration). Original blob unrecoverable.
-- Verified by: full 19-migration replay into an empty database == live schema (prisma migrate diff empty).

-- CreateEnum
CREATE TYPE "AfterSalesResponsibility" AS ENUM ('CUSTOMER', 'MERCHANT', 'SUPPLIER', 'PLATFORM');

-- CreateEnum
CREATE TYPE "AfterSalesShipmentDirection" AS ENUM ('RETURN', 'REPLACEMENT');

-- CreateEnum
CREATE TYPE "AfterSalesStatus" AS ENUM ('REQUESTED', 'APPROVED', 'REJECTED', 'CANCELLED', 'AWAITING_SUPPLIER', 'AWAITING_RETURN', 'RETURN_RECEIVED', 'AWAITING_REPLACEMENT', 'COMPLETED', 'MANUAL_REVIEW');

-- CreateEnum
CREATE TYPE "AfterSalesType" AS ENUM ('REFUND', 'RETURN', 'EXCHANGE');

-- CreateTable
CREATE TABLE "after_sales_cases" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "order_id" UUID NOT NULL,
    "type" "AfterSalesType" NOT NULL,
    "status" "AfterSalesStatus" NOT NULL DEFAULT 'REQUESTED',
    "reason" TEXT NOT NULL,
    "currency" TEXT NOT NULL DEFAULT 'CNY',
    "refund_amount" DECIMAL(14,4),
    "requested_by_id" UUID,
    "reviewed_by_id" UUID,
    "reviewed_at" TIMESTAMP(3),
    "resolved_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "after_sales_cases_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "after_sales_items" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "case_id" UUID NOT NULL,
    "order_item_id" UUID NOT NULL,
    "purchase_order_id" UUID,
    "quantity" INTEGER NOT NULL,
    "refund_amount" DECIMAL(14,4) NOT NULL,
    "responsibility" "AfterSalesResponsibility" NOT NULL DEFAULT 'MERCHANT',
    "supplier_result" JSONB,
    "note" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "after_sales_items_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "after_sales_shipments" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "case_id" UUID NOT NULL,
    "after_sales_item_id" UUID,
    "direction" "AfterSalesShipmentDirection" NOT NULL,
    "carrier" TEXT NOT NULL,
    "tracking_number" TEXT NOT NULL,
    "status" "ShipmentStatus" NOT NULL DEFAULT 'SHIPPED',
    "shipped_at" TIMESTAMP(3),
    "delivered_at" TIMESTAMP(3),
    "payload" JSONB,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "after_sales_shipments_pkey" PRIMARY KEY ("id")
);

-- AlterTable
ALTER TABLE "purchase_orders" ADD COLUMN "after_sales_case_id" UUID;

-- CreateIndex
CREATE INDEX "after_sales_cases_order_id_idx" ON "after_sales_cases"("order_id");

-- CreateIndex
CREATE INDEX "after_sales_cases_tenant_id_status_created_at_idx" ON "after_sales_cases"("tenant_id", "status", "created_at");

-- CreateIndex
CREATE UNIQUE INDEX "after_sales_items_case_id_order_item_id_key" ON "after_sales_items"("case_id", "order_item_id");

-- CreateIndex
CREATE INDEX "after_sales_items_order_item_id_idx" ON "after_sales_items"("order_item_id");

-- CreateIndex
CREATE INDEX "after_sales_items_tenant_id_purchase_order_id_idx" ON "after_sales_items"("tenant_id", "purchase_order_id");

-- CreateIndex
CREATE INDEX "after_sales_shipments_after_sales_item_id_idx" ON "after_sales_shipments"("after_sales_item_id");

-- CreateIndex
CREATE UNIQUE INDEX "after_sales_shipments_case_id_tracking_number_key" ON "after_sales_shipments"("case_id", "tracking_number");

-- CreateIndex
CREATE INDEX "after_sales_shipments_tenant_id_direction_status_idx" ON "after_sales_shipments"("tenant_id", "direction", "status");

-- CreateIndex
CREATE INDEX "purchase_orders_after_sales_case_id_idx" ON "purchase_orders"("after_sales_case_id");

-- AddForeignKey
ALTER TABLE "after_sales_cases" ADD CONSTRAINT "after_sales_cases_order_id_fkey" FOREIGN KEY ("order_id") REFERENCES "orders"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "after_sales_cases" ADD CONSTRAINT "after_sales_cases_requested_by_id_fkey" FOREIGN KEY ("requested_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "after_sales_cases" ADD CONSTRAINT "after_sales_cases_reviewed_by_id_fkey" FOREIGN KEY ("reviewed_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "after_sales_cases" ADD CONSTRAINT "after_sales_cases_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "after_sales_items" ADD CONSTRAINT "after_sales_items_case_id_fkey" FOREIGN KEY ("case_id") REFERENCES "after_sales_cases"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "after_sales_items" ADD CONSTRAINT "after_sales_items_order_item_id_fkey" FOREIGN KEY ("order_item_id") REFERENCES "order_items"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "after_sales_items" ADD CONSTRAINT "after_sales_items_purchase_order_id_fkey" FOREIGN KEY ("purchase_order_id") REFERENCES "purchase_orders"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "after_sales_items" ADD CONSTRAINT "after_sales_items_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "after_sales_shipments" ADD CONSTRAINT "after_sales_shipments_after_sales_item_id_fkey" FOREIGN KEY ("after_sales_item_id") REFERENCES "after_sales_items"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "after_sales_shipments" ADD CONSTRAINT "after_sales_shipments_case_id_fkey" FOREIGN KEY ("case_id") REFERENCES "after_sales_cases"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "after_sales_shipments" ADD CONSTRAINT "after_sales_shipments_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "purchase_orders" ADD CONSTRAINT "purchase_orders_after_sales_case_id_fkey" FOREIGN KEY ("after_sales_case_id") REFERENCES "after_sales_cases"("id") ON DELETE SET NULL ON UPDATE CASCADE;

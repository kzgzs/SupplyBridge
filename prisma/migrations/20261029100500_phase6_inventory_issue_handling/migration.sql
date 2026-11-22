-- REBUILT (Route B). Basis: DDL diff between an intact-migrations-only replay database and the
-- live phase-83 database (objects originally created by this migration). Original blob unrecoverable.
-- Verified by: full 19-migration replay into an empty database == live schema (prisma migrate diff empty).

-- CreateEnum
CREATE TYPE "InventoryIssueActionType" AS ENUM ('ACKNOWLEDGE', 'RESOLVE', 'IGNORE', 'REOPEN');

-- CreateEnum
CREATE TYPE "InventoryIssueStatus" AS ENUM ('OPEN', 'RESOLVED', 'ACKNOWLEDGED', 'IGNORED');

-- CreateEnum
CREATE TYPE "InventoryIssueType" AS ENUM ('SNAPSHOT_MISSING', 'SNAPSHOT_STALE', 'SNAPSHOT_QUANTITY_INVALID', 'OVER_RESERVED', 'RESERVATION_ASSOCIATION_MISSING', 'RESERVATION_STATUS_MISMATCH', 'ACTIVE_AFTER_BUSINESS_TERMINATED', 'AGED_UNCONFIRMED_PURCHASE', 'AMBIGUOUS_EXTERNAL_PURCHASE', 'DUPLICATE_MOVEMENT', 'MOVEMENT_LEDGER_MISMATCH');

-- CreateTable
CREATE TABLE "inventory_reconciliation_issues" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "type" "InventoryIssueType" NOT NULL,
    "fingerprint" TEXT NOT NULL,
    "supplier_product_id" UUID,
    "sku_id" UUID,
    "reservation_id" UUID,
    "order_id" UUID,
    "purchase_order_id" UUID,
    "summary" TEXT NOT NULL,
    "details" JSONB,
    "status" "InventoryIssueStatus" NOT NULL DEFAULT 'OPEN',
    "severity" "InventoryIssueSeverity" NOT NULL DEFAULT 'WARNING',
    "detected_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "last_seen_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "resolved_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,
    "acknowledged_at" TIMESTAMP(3),
    "ignored_at" TIMESTAMP(3),
    "acknowledged_by_id" UUID,
    "resolved_by_id" UUID,
    "ignored_by_id" UUID,
    "last_note" TEXT,

    CONSTRAINT "inventory_reconciliation_issues_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "inventory_issue_actions" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "issue_id" UUID NOT NULL,
    "actor_id" UUID NOT NULL,
    "action" "InventoryIssueActionType" NOT NULL,
    "from_status" "InventoryIssueStatus" NOT NULL,
    "to_status" "InventoryIssueStatus" NOT NULL,
    "note" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "inventory_issue_actions_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "inventory_reconciliation_issues_order_id_idx" ON "inventory_reconciliation_issues"("order_id");

-- CreateIndex
CREATE INDEX "inventory_reconciliation_issues_purchase_order_id_idx" ON "inventory_reconciliation_issues"("purchase_order_id");

-- CreateIndex
CREATE INDEX "inventory_reconciliation_issues_reservation_id_idx" ON "inventory_reconciliation_issues"("reservation_id");

-- CreateIndex
CREATE INDEX "inventory_reconciliation_issues_tenant_id_status_type_idx" ON "inventory_reconciliation_issues"("tenant_id", "status", "type");

-- CreateIndex
CREATE UNIQUE INDEX "inventory_reconciliation_issues_tenant_id_type_fingerprint_key" ON "inventory_reconciliation_issues"("tenant_id", "type", "fingerprint");

-- CreateIndex
CREATE INDEX "inventory_issue_actions_tenant_id_issue_id_created_at_idx" ON "inventory_issue_actions"("tenant_id", "issue_id", "created_at");

-- AddForeignKey
ALTER TABLE "inventory_reconciliation_issues" ADD CONSTRAINT "inventory_reconciliation_issues_acknowledged_by_id_fkey" FOREIGN KEY ("acknowledged_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "inventory_reconciliation_issues" ADD CONSTRAINT "inventory_reconciliation_issues_ignored_by_id_fkey" FOREIGN KEY ("ignored_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "inventory_reconciliation_issues" ADD CONSTRAINT "inventory_reconciliation_issues_resolved_by_id_fkey" FOREIGN KEY ("resolved_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "inventory_reconciliation_issues" ADD CONSTRAINT "inventory_reconciliation_issues_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "inventory_issue_actions" ADD CONSTRAINT "inventory_issue_actions_actor_id_fkey" FOREIGN KEY ("actor_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "inventory_issue_actions" ADD CONSTRAINT "inventory_issue_actions_issue_id_fkey" FOREIGN KEY ("issue_id") REFERENCES "inventory_reconciliation_issues"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "inventory_issue_actions" ADD CONSTRAINT "inventory_issue_actions_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;


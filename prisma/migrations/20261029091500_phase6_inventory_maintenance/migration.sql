-- REBUILT (Route B). Basis: DDL diff between an intact-migrations-only replay database and the
-- live phase-83 database (objects originally created by this migration). Original blob unrecoverable.
-- Verified by: full 19-migration replay into an empty database == live schema (prisma migrate diff empty).

-- CreateEnum
CREATE TYPE "InventoryAlertStatus" AS ENUM ('OPEN', 'RESOLVED');

-- CreateEnum
CREATE TYPE "InventoryIssueSeverity" AS ENUM ('WARNING', 'CRITICAL');

-- CreateTable
CREATE TABLE "inventory_alerts" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "type" TEXT NOT NULL,
    "severity" "InventoryIssueSeverity" NOT NULL,
    "status" "InventoryAlertStatus" NOT NULL DEFAULT 'OPEN',
    "target_type" TEXT NOT NULL,
    "target_id" UUID NOT NULL,
    "title" TEXT NOT NULL,
    "message" TEXT NOT NULL,
    "fingerprint" TEXT NOT NULL,
    "last_seen_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "resolved_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "inventory_alerts_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "inventory_alerts_fingerprint_key" ON "inventory_alerts"("fingerprint");

-- CreateIndex
CREATE INDEX "inventory_alerts_target_type_target_id_idx" ON "inventory_alerts"("target_type", "target_id");

-- CreateIndex
CREATE UNIQUE INDEX "inventory_alerts_tenant_id_fingerprint_key" ON "inventory_alerts"("tenant_id", "fingerprint");

-- CreateIndex
CREATE INDEX "inventory_alerts_tenant_id_status_type_idx" ON "inventory_alerts"("tenant_id", "status", "type");

-- AddForeignKey
ALTER TABLE "inventory_alerts" ADD CONSTRAINT "inventory_alerts_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;

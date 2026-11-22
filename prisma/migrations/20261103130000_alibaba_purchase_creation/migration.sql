-- REBUILT (Route B). Basis: DDL diff between an intact-migrations-only replay database and the
-- live phase-83 database (objects originally created by this migration). Original blob unrecoverable.
-- Verified by: full 19-migration replay into an empty database == live schema (prisma migrate diff empty).

-- CreateEnum
CREATE TYPE "AlibabaPurchaseAttemptStatus" AS ENUM ('IN_PROGRESS', 'CREATED', 'FAILED', 'UNKNOWN', 'VERIFIED_FOUND', 'VERIFIED_NOT_FOUND', 'VERIFIED_UNKNOWN', 'VERIFIED_UNREADABLE');

-- CreateEnum
CREATE TYPE "PurchaseVerificationMethod" AS ENUM ('AUTO_QUERY', 'MANUAL');

-- CreateEnum
CREATE TYPE "PurchaseVerificationResult" AS ENUM ('RECEIVED', 'ACCEPTED', 'REJECTED', 'CANCELLED', 'NOT_FOUND', 'UNSUPPORTED', 'AMBIGUOUS', 'MANUAL_EVIDENCE');

-- CreateTable
CREATE TABLE "alibaba_purchase_attempts" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "purchase_order_id" UUID NOT NULL,
    "preview_id" UUID NOT NULL,
    "out_order_id" TEXT NOT NULL,
    "mode" "AlibabaPurchaseMode" NOT NULL,
    "status" "AlibabaPurchaseAttemptStatus" NOT NULL DEFAULT 'IN_PROGRESS',
    "external_order_id" TEXT,
    "request_snapshot" JSONB NOT NULL,
    "response_snapshot" JSONB,
    "error_code" TEXT,
    "error_message" TEXT,
    "last_checked_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "alibaba_purchase_attempts_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "purchase_order_verifications" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "purchase_order_id" UUID NOT NULL,
    "method" "PurchaseVerificationMethod" NOT NULL,
    "result" "PurchaseVerificationResult" NOT NULL,
    "actor_id" UUID,
    "supplier_order_number" TEXT,
    "summary" TEXT NOT NULL,
    "details" JSONB,
    "checked_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "purchase_order_verifications_pkey" PRIMARY KEY ("id")
);

-- AlterTable
ALTER TABLE "purchase_orders" ADD COLUMN "alibaba_out_order_id" TEXT,
ADD COLUMN "last_verification_error" TEXT,
ADD COLUMN "last_verified_at" TIMESTAMP(3),
ADD COLUMN "requires_manual_verification" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN "safe_to_resubmit" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN "verification_result" "PurchaseVerificationResult";

-- AlterTable
ALTER TABLE "inventory_reservations" ADD COLUMN "submitted_at" TIMESTAMP(3);

-- CreateIndex
CREATE UNIQUE INDEX "alibaba_purchase_attempts_out_order_id_key" ON "alibaba_purchase_attempts"("out_order_id");

-- CreateIndex
CREATE UNIQUE INDEX "alibaba_purchase_attempts_purchase_order_id_key" ON "alibaba_purchase_attempts"("purchase_order_id");

-- CreateIndex
CREATE INDEX "alibaba_purchase_attempts_tenant_status_idx" ON "alibaba_purchase_attempts"("tenant_id", "status");

-- CreateIndex
CREATE INDEX "purchase_order_verifications_tenant_id_purchase_order_id_checke" ON "purchase_order_verifications"("tenant_id", "purchase_order_id", "checked_at");

-- CreateIndex
CREATE UNIQUE INDEX "purchase_orders_alibaba_out_order_id_key" ON "purchase_orders"("alibaba_out_order_id");

-- AddForeignKey
ALTER TABLE "alibaba_purchase_attempts" ADD CONSTRAINT "alibaba_purchase_attempts_purchase_order_id_fkey" FOREIGN KEY ("purchase_order_id") REFERENCES "purchase_orders"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "alibaba_purchase_attempts" ADD CONSTRAINT "alibaba_purchase_attempts_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "purchase_order_verifications" ADD CONSTRAINT "purchase_order_verifications_actor_id_fkey" FOREIGN KEY ("actor_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "purchase_order_verifications" ADD CONSTRAINT "purchase_order_verifications_purchase_order_id_fkey" FOREIGN KEY ("purchase_order_id") REFERENCES "purchase_orders"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "purchase_order_verifications" ADD CONSTRAINT "purchase_order_verifications_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;

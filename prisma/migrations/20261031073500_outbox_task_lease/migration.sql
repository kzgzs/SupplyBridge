-- AlterTable
ALTER TABLE "outbox_tasks" ADD COLUMN "lease_version" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN "lease_holder" TEXT,
ADD COLUMN "lease_token" TEXT,
ADD COLUMN "leased_at" TIMESTAMP(3),
ADD COLUMN "lease_expires_at" TIMESTAMP(3);

-- CreateIndex
CREATE INDEX "outbox_tasks_status_lease_expires_at_idx" ON "outbox_tasks"("status", "lease_expires_at");

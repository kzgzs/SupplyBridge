-- AlterTable
ALTER TABLE "outbox_tasks" ADD COLUMN "external_call_started_at" TIMESTAMP(3),
ADD COLUMN "external_call_completed_at" TIMESTAMP(3);

-- CreateIndex
CREATE INDEX "outbox_tasks_external_call_started_at_idx" ON "outbox_tasks"("external_call_started_at");
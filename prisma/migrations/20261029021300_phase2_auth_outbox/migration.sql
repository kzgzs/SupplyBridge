-- CreateEnum
CREATE TYPE "OutboxStatus" AS ENUM ('PENDING', 'ENQUEUED', 'COMPLETED', 'FAILED', 'DEAD');

-- CreateTable
CREATE TABLE "outbox_tasks" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "topic" TEXT NOT NULL,
    "idempotency_key" TEXT,
    "payload" JSONB,
    "status" "OutboxStatus" NOT NULL DEFAULT 'PENDING',
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "max_attempts" INTEGER NOT NULL DEFAULT 10,
    "available_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "last_error" TEXT,
    "enqueued_at" TIMESTAMP(3),
    "processed_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "outbox_tasks_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "outbox_tasks_status_available_at_idx" ON "outbox_tasks"("status", "available_at");

-- CreateIndex
CREATE UNIQUE INDEX "outbox_tasks_tenant_id_topic_idempotency_key_key" ON "outbox_tasks"("tenant_id", "topic", "idempotency_key");

-- AddForeignKey
ALTER TABLE "outbox_tasks" ADD CONSTRAINT "outbox_tasks_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;

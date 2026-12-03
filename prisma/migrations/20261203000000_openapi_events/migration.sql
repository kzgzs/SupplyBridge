-- 第九十一/九十二阶段：开放 API Key / 事件订阅 / 开放事件投递日志（additive）

CREATE TYPE "OpenApiKeyStatus" AS ENUM ('ACTIVE', 'REVOKED');

CREATE TABLE "open_api_keys" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "key_prefix" TEXT NOT NULL,
    "key_hash" TEXT NOT NULL,
    "status" "OpenApiKeyStatus" NOT NULL DEFAULT 'ACTIVE',
    "last_used_at" TIMESTAMP(3),
    "revoked_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "open_api_keys_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "event_subscriptions" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "url" TEXT NOT NULL,
    "events" JSONB NOT NULL DEFAULT '[]',
    "secret" TEXT NOT NULL,
    "enabled" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "event_subscriptions_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "open_api_deliveries" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "subscription_id" UUID NOT NULL,
    "event" TEXT NOT NULL,
    "status" TEXT NOT NULL,
    "error" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "open_api_deliveries_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "open_api_keys_key_hash_key" ON "open_api_keys"("key_hash");
CREATE INDEX "open_api_keys_tenant_id_status_idx" ON "open_api_keys"("tenant_id", "status");
CREATE INDEX "event_subscriptions_tenant_id_enabled_idx" ON "event_subscriptions"("tenant_id", "enabled");
CREATE INDEX "open_api_deliveries_tenant_id_created_at_idx" ON "open_api_deliveries"("tenant_id", "created_at");

ALTER TABLE "open_api_keys" ADD CONSTRAINT "open_api_keys_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "event_subscriptions" ADD CONSTRAINT "event_subscriptions_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "open_api_deliveries" ADD CONSTRAINT "open_api_deliveries_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;
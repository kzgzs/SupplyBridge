-- 平台运营增强：租户备注/服务期限、支付网关后台配置、订阅购买联动、自定义供应链渠道
ALTER TABLE "tenants" ADD COLUMN "admin_note" TEXT;

ALTER TABLE "suppliers" ADD COLUMN "channel_type" TEXT NOT NULL DEFAULT 'MOCK';

ALTER TABLE "platform_settings" ADD COLUMN "payments_sandbox" BOOLEAN;

ALTER TABLE "payment_transactions" ADD COLUMN "plan_code" TEXT;
ALTER TABLE "payment_transactions" ADD COLUMN "service_days" INTEGER;

CREATE TABLE "payment_gateway_configs" (
  "provider" "PaymentProvider" NOT NULL,
  "config_enc" TEXT,
  "enabled" BOOLEAN NOT NULL DEFAULT true,
  "updated_at" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "payment_gateway_configs_pkey" PRIMARY KEY ("provider")
);

CREATE TABLE "custom_channel_configs" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "tenant_id" UUID NOT NULL,
  "name" TEXT NOT NULL,
  "base_url" TEXT NOT NULL,
  "token_enc" TEXT,
  "enabled" BOOLEAN NOT NULL DEFAULT true,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "custom_channel_configs_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "custom_channel_configs_tenant_id_key" ON "custom_channel_configs"("tenant_id");

ALTER TABLE "custom_channel_configs" ADD CONSTRAINT "custom_channel_configs_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;
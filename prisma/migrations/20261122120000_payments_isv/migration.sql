-- 支付网关交易表 + 1688 ISV 第三方模式平台级配置（additive）

CREATE TYPE "PaymentProvider" AS ENUM ('WECHAT_PAY', 'ALIPAY', 'STRIPE', 'PAYPAL', 'PAYONEER');
CREATE TYPE "PaymentStatus" AS ENUM ('CREATED', 'PENDING', 'PAID', 'FAILED', 'REFUNDED', 'CLOSED');
CREATE TYPE "IsvMode" AS ENUM ('SELF_USE', 'ISV');

CREATE TABLE "payment_transactions" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "provider" "PaymentProvider" NOT NULL,
    "out_trade_no" TEXT NOT NULL,
    "purpose" TEXT NOT NULL,
    "amount" DECIMAL(14,4) NOT NULL,
    "currency" TEXT NOT NULL DEFAULT 'CNY',
    "status" "PaymentStatus" NOT NULL DEFAULT 'CREATED',
    "provider_trade_no" TEXT,
    "pay_url" TEXT,
    "raw" JSONB,
    "paid_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "payment_transactions_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "platform_isv_config" (
    "id" UUID NOT NULL,
    "mode" "IsvMode" NOT NULL DEFAULT 'SELF_USE',
    "enabled" BOOLEAN NOT NULL DEFAULT false,
    "app_key" TEXT,
    "app_secret_enc" TEXT,
    "service_market_url" TEXT,
    "authorize_url" TEXT,
    "updated_at" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "platform_isv_config_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "payment_transactions_out_trade_no_key" ON "payment_transactions"("out_trade_no");
CREATE INDEX "payment_transactions_tenant_id_status_idx" ON "payment_transactions"("tenant_id", "status");

ALTER TABLE "payment_transactions" ADD CONSTRAINT "payment_transactions_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;
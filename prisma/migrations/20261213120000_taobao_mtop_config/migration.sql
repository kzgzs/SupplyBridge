-- CreateTable
CREATE TABLE "taobao_mtop_configs" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "token_enc" TEXT,
    "cookie_enc" TEXT,
    "enabled" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "taobao_mtop_configs_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "taobao_mtop_configs_tenant_id_key" ON "taobao_mtop_configs"("tenant_id");

-- AddForeignKey
ALTER TABLE "taobao_mtop_configs" ADD CONSTRAINT "taobao_mtop_configs_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;

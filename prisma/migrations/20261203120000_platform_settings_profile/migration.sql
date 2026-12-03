-- AlterTable
ALTER TABLE "users" ADD COLUMN     "alipay_account" TEXT,
ADD COLUMN     "email_verified_at" TIMESTAMP(3),
ADD COLUMN     "phone" TEXT,
ADD COLUMN     "phone_verified_at" TIMESTAMP(3),
ADD COLUMN     "real_name" TEXT,
ADD COLUMN     "wechat_id" TEXT;

-- CreateTable
CREATE TABLE "platform_settings" (
    "id" UUID NOT NULL,
    "registration_enabled" BOOLEAN NOT NULL DEFAULT false,
    "seo_title" TEXT,
    "seo_keywords" TEXT,
    "seo_description" TEXT,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "platform_settings_pkey" PRIMARY KEY ("id")
);


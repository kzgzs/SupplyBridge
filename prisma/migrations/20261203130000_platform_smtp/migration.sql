-- AlterTable
ALTER TABLE "platform_settings" ADD COLUMN     "smtp_from" TEXT,
ADD COLUMN     "smtp_host" TEXT,
ADD COLUMN     "smtp_pass_enc" TEXT,
ADD COLUMN     "smtp_port" INTEGER NOT NULL DEFAULT 465,
ADD COLUMN     "smtp_user" TEXT;


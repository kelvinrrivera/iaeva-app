-- AlterTable
ALTER TABLE "OtpCode" ALTER COLUMN "expiresAt" SET DEFAULT NOW() + interval '5 minutes';

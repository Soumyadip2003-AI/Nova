-- CreateEnum
CREATE TYPE "BackendMode" AS ENUM ('SQLITE', 'NEON_POSTGRES', 'SUPABASE');

-- AlterTable
ALTER TABLE "Project" ADD COLUMN "backendMode" "BackendMode" NOT NULL DEFAULT 'SQLITE';
ALTER TABLE "Project" ADD COLUMN "managedDbRef" TEXT;
ALTER TABLE "Project" ADD COLUMN "authEnabled" BOOLEAN NOT NULL DEFAULT false;

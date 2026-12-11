-- AlterTable
ALTER TABLE "Project" ADD COLUMN "isPublic" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN "shareSlug" TEXT;

-- AlterTable
ALTER TABLE "Fragment" ADD COLUMN "dbSnapshotPath" TEXT;

-- CreateIndex
CREATE UNIQUE INDEX "Project_shareSlug_key" ON "Project"("shareSlug");

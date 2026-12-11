-- AlterTable
ALTER TABLE "Project" ADD COLUMN "githubRepoFullName" TEXT;
ALTER TABLE "Project" ADD COLUMN "githubBranch" TEXT;
ALTER TABLE "Project" ADD COLUMN "githubLastCommitSha" TEXT;
ALTER TABLE "Project" ADD COLUMN "githubTokenEnc" TEXT;
ALTER TABLE "Project" ADD COLUMN "vercelProjectId" TEXT;
ALTER TABLE "Project" ADD COLUMN "vercelProjectName" TEXT;
ALTER TABLE "Project" ADD COLUMN "vercelProductionUrl" TEXT;
ALTER TABLE "Project" ADD COLUMN "vercelCustomDomain" TEXT;
ALTER TABLE "Project" ADD COLUMN "vercelTokenEnc" TEXT;

-- CreateEnum
CREATE TYPE "ApplyStatus" AS ENUM ('PREPARING', 'READY', 'QUEUED', 'WORKING', 'SUBMITTED', 'NEEDS_USER');

-- AlterTable
ALTER TABLE "Profile" ADD COLUMN     "currentSalary" TEXT NOT NULL DEFAULT '',
ADD COLUMN     "expectedSalary" TEXT NOT NULL DEFAULT '',
ADD COLUMN     "heardFrom" TEXT NOT NULL DEFAULT '',
ADD COLUMN     "relocate" TEXT NOT NULL DEFAULT '',
ADD COLUMN     "workCountries" TEXT[] DEFAULT ARRAY[]::TEXT[];

-- CreateTable
CREATE TABLE "Hunt" (
    "userId" UUID NOT NULL,
    "role" TEXT NOT NULL,
    "location" TEXT NOT NULL DEFAULT '',
    "country" CHAR(2) NOT NULL DEFAULT 'in',
    "count" INTEGER NOT NULL DEFAULT 5,
    "daily" BOOLEAN NOT NULL DEFAULT false,
    "lastRunAt" TIMESTAMP(3),
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Hunt_pkey" PRIMARY KEY ("userId")
);

-- CreateTable
CREATE TABLE "ApplyItem" (
    "applicationId" UUID NOT NULL,
    "userId" UUID NOT NULL,
    "status" "ApplyStatus" NOT NULL DEFAULT 'PREPARING',
    "detail" TEXT NOT NULL DEFAULT '',
    "fingerprint" TEXT,
    "expiresAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ApplyItem_pkey" PRIMARY KEY ("applicationId")
);

-- CreateIndex
CREATE INDEX "Hunt_daily_lastRunAt_idx" ON "Hunt"("daily", "lastRunAt");

-- CreateIndex
CREATE INDEX "ApplyItem_userId_status_idx" ON "ApplyItem"("userId", "status");

-- AddForeignKey
ALTER TABLE "Hunt" ADD CONSTRAINT "Hunt_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ApplyItem" ADD CONSTRAINT "ApplyItem_applicationId_fkey" FOREIGN KEY ("applicationId") REFERENCES "Application"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ApplyItem" ADD CONSTRAINT "ApplyItem_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

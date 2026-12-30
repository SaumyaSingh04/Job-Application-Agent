-- CreateEnum
CREATE TYPE "OutreachStatus" AS ENUM ('DRAFT', 'SENDING', 'SENT', 'FAILED');

-- AlterEnum
ALTER TYPE "DocumentType" ADD VALUE 'INTERVIEW_PREP';

-- AlterTable
ALTER TABLE "Application" ADD COLUMN     "contacts" JSONB;

-- AlterTable
ALTER TABLE "Profile" ADD COLUMN     "blockedEmails" TEXT[] DEFAULT ARRAY[]::TEXT[];

-- AlterTable
ALTER TABLE "UserJob" ADD COLUMN     "duplicateOf" UUID;

-- CreateTable
CREATE TABLE "OutreachEmail" (
    "id" UUID NOT NULL,
    "userId" UUID NOT NULL,
    "applicationId" UUID NOT NULL,
    "recipient" TEXT NOT NULL,
    "subject" TEXT NOT NULL,
    "body" TEXT NOT NULL,
    "warnings" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "status" "OutreachStatus" NOT NULL DEFAULT 'DRAFT',
    "error" TEXT NOT NULL DEFAULT '',
    "sentAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "OutreachEmail_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "OutreachEmail_userId_status_idx" ON "OutreachEmail"("userId", "status");

-- CreateIndex
CREATE UNIQUE INDEX "OutreachEmail_applicationId_recipient_key" ON "OutreachEmail"("applicationId", "recipient");

-- AddForeignKey
ALTER TABLE "OutreachEmail" ADD CONSTRAINT "OutreachEmail_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "OutreachEmail" ADD CONSTRAINT "OutreachEmail_applicationId_fkey" FOREIGN KEY ("applicationId") REFERENCES "Application"("id") ON DELETE CASCADE ON UPDATE CASCADE;

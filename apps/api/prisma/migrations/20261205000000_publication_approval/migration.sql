-- Additive review metadata. Existing data is retained and is NOT marked approved.
CREATE TYPE "ApprovalStatus" AS ENUM ('NOT_SUBMITTED', 'PENDING', 'APPROVED', 'REJECTED', 'LEGACY');
ALTER TYPE "EmailKind" ADD VALUE 'APPROVAL_REQUESTED';
ALTER TYPE "EmailKind" ADD VALUE 'APPROVAL_DECIDED';
ALTER TYPE "NotificationKind" ADD VALUE 'APPROVAL_REQUESTED';
ALTER TYPE "NotificationKind" ADD VALUE 'APPROVAL_DECIDED';

ALTER TABLE "Organization"
  ADD COLUMN "approvalStatus" "ApprovalStatus" NOT NULL DEFAULT 'NOT_SUBMITTED',
  ADD COLUMN "approvalVersion" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN "approvalRequestedAt" TIMESTAMPTZ(3),
  ADD COLUMN "approvalRequestedById" UUID,
  ADD COLUMN "approvalReviewedAt" TIMESTAMPTZ(3),
  ADD COLUMN "approvalReviewedById" UUID,
  ADD COLUMN "approvalReason" VARCHAR(500) NOT NULL DEFAULT '';
ALTER TABLE "Event"
  ADD COLUMN "approvalStatus" "ApprovalStatus" NOT NULL DEFAULT 'NOT_SUBMITTED',
  ADD COLUMN "approvalVersion" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN "approvalRequestedAt" TIMESTAMPTZ(3),
  ADD COLUMN "approvalRequestedById" UUID,
  ADD COLUMN "approvalReviewedAt" TIMESTAMPTZ(3),
  ADD COLUMN "approvalReviewedById" UUID,
  ADD COLUMN "approvalReason" VARCHAR(500) NOT NULL DEFAULT '';

CREATE INDEX "Organization_approvalStatus_createdAt_idx" ON "Organization"("approvalStatus", "createdAt");
CREATE INDEX "Event_approvalStatus_createdAt_idx" ON "Event"("approvalStatus", "createdAt");
ALTER TABLE "Organization" ADD CONSTRAINT "Organization_approvalRequestedById_fkey" FOREIGN KEY ("approvalRequestedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "Organization" ADD CONSTRAINT "Organization_approvalReviewedById_fkey" FOREIGN KEY ("approvalReviewedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "Event" ADD CONSTRAINT "Event_approvalRequestedById_fkey" FOREIGN KEY ("approvalRequestedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "Event" ADD CONSTRAINT "Event_approvalReviewedById_fkey" FOREIGN KEY ("approvalReviewedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- CreateEnum
CREATE TYPE "SubscriptionPlan" AS ENUM ('FREE', 'PRO', 'BUSINESS');

-- CreateEnum
CREATE TYPE "SubscriptionState" AS ENUM ('ACTIVE', 'TRIALING', 'PAST_DUE', 'CANCELLED', 'EXPIRED');

-- CreateEnum
CREATE TYPE "ReviewState" AS ENUM ('OPEN', 'IN_REVIEW', 'RESOLVED', 'DISMISSED');

-- AlterTable
ALTER TABLE "Event" ADD COLUMN     "moderationBlockedAt" TIMESTAMPTZ(3),
ADD COLUMN     "moderationReason" VARCHAR(500) NOT NULL DEFAULT '';

-- CreateTable
CREATE TABLE "OrganizationSubscription" (
    "organizationId" UUID NOT NULL,
    "plan" "SubscriptionPlan" NOT NULL DEFAULT 'FREE',
    "state" "SubscriptionState" NOT NULL DEFAULT 'ACTIVE',
    "endsAt" TIMESTAMPTZ(3),
    "revision" INTEGER NOT NULL DEFAULT 1,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "OrganizationSubscription_pkey" PRIMARY KEY ("organizationId")
);

-- CreateTable
CREATE TABLE "SubscriptionChange" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "actorId" UUID NOT NULL,
    "plan" "SubscriptionPlan" NOT NULL,
    "state" "SubscriptionState" NOT NULL,
    "endsAt" TIMESTAMPTZ(3),
    "reason" VARCHAR(500) NOT NULL,
    "revision" INTEGER NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "SubscriptionChange_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SupportRequest" (
    "id" UUID NOT NULL,
    "userId" UUID NOT NULL,
    "subject" VARCHAR(180) NOT NULL,
    "message" VARCHAR(4000) NOT NULL,
    "state" "ReviewState" NOT NULL DEFAULT 'OPEN',
    "response" VARCHAR(4000) NOT NULL DEFAULT '',
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "SupportRequest_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ContentReport" (
    "id" UUID NOT NULL,
    "userId" UUID NOT NULL,
    "eventId" UUID NOT NULL,
    "reason" VARCHAR(1000) NOT NULL,
    "state" "ReviewState" NOT NULL DEFAULT 'OPEN',
    "reviewNote" VARCHAR(1000) NOT NULL DEFAULT '',
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "ContentReport_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "OrganizationSubscription_state_endsAt_idx" ON "OrganizationSubscription"("state", "endsAt");

-- CreateIndex
CREATE INDEX "SubscriptionChange_organizationId_createdAt_idx" ON "SubscriptionChange"("organizationId", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "SubscriptionChange_organizationId_revision_key" ON "SubscriptionChange"("organizationId", "revision");

-- CreateIndex
CREATE INDEX "SupportRequest_userId_createdAt_idx" ON "SupportRequest"("userId", "createdAt");

-- CreateIndex
CREATE INDEX "SupportRequest_state_createdAt_idx" ON "SupportRequest"("state", "createdAt");

-- CreateIndex
CREATE INDEX "ContentReport_state_createdAt_idx" ON "ContentReport"("state", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "ContentReport_userId_eventId_key" ON "ContentReport"("userId", "eventId");

-- AddForeignKey
ALTER TABLE "OrganizationSubscription" ADD CONSTRAINT "OrganizationSubscription_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SubscriptionChange" ADD CONSTRAINT "SubscriptionChange_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SubscriptionChange" ADD CONSTRAINT "SubscriptionChange_actorId_fkey" FOREIGN KEY ("actorId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SupportRequest" ADD CONSTRAINT "SupportRequest_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ContentReport" ADD CONSTRAINT "ContentReport_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ContentReport" ADD CONSTRAINT "ContentReport_eventId_fkey" FOREIGN KEY ("eventId") REFERENCES "Event"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Access grants have no provider, currency, price or payment-success fields.
ALTER TABLE "OrganizationSubscription" ADD CONSTRAINT "OrganizationSubscription_revision_check" CHECK ("revision" > 0);
ALTER TABLE "OrganizationSubscription" ADD CONSTRAINT "OrganizationSubscription_term_check" CHECK (
  ("plan" = 'FREE' AND "state" = 'ACTIVE' AND "endsAt" IS NULL) OR
  ("plan" <> 'FREE' AND "endsAt" IS NOT NULL)
);
ALTER TABLE "SubscriptionChange" ADD CONSTRAINT "SubscriptionChange_revision_check" CHECK ("revision" > 0);
ALTER TABLE "Event" ADD CONSTRAINT "Event_moderation_publication_check" CHECK (
  "moderationBlockedAt" IS NULL OR "status" <> 'PUBLISHED'
);

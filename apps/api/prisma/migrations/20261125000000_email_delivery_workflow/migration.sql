ALTER TYPE "EmailKind" ADD VALUE 'EVENT_REMINDER';
ALTER TYPE "EmailKind" ADD VALUE 'EVENT_UPDATED';
ALTER TYPE "EmailKind" ADD VALUE 'EVENT_CANCELLED';
ALTER TYPE "EmailKind" ADD VALUE 'CERTIFICATE_NOTIFICATION';

ALTER TABLE "Registration" ADD COLUMN "locale" VARCHAR(2) NOT NULL DEFAULT 'en';
UPDATE "Registration" r SET "locale" = u."locale" FROM "User" u
WHERE r."userId" = u."id" AND u."locale" IN ('en', 'ar');
ALTER TABLE "Ticket" ADD COLUMN "guestAccessEncrypted" TEXT;
ALTER TABLE "Certificate"
  ADD COLUMN "generationAttempts" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN "generationLeaseUntil" TIMESTAMPTZ(3),
  ADD COLUMN "generationLeaseToken" UUID,
  ADD COLUMN "generationNextAttemptAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;
CREATE INDEX "Certificate_status_generationNextAttemptAt_idx" ON "Certificate"("status", "generationNextAttemptAt");

ALTER TABLE "EmailOutbox"
  ADD COLUMN "registrationId" UUID,
  ADD COLUMN "certificateId" UUID,
  ADD COLUMN "dedupeKey" VARCHAR(200),
  ADD COLUMN "leaseToken" UUID,
  ADD COLUMN "providerAcceptedAt" TIMESTAMPTZ(3),
  ADD COLUMN "providerMessageId" VARCHAR(320),
  ADD COLUMN "providerResponseCode" VARCHAR(3),
  ADD COLUMN "lastFailureCode" VARCHAR(40);
CREATE UNIQUE INDEX "EmailOutbox_dedupeKey_key" ON "EmailOutbox"("dedupeKey");
CREATE INDEX "EmailOutbox_registrationId_idx" ON "EmailOutbox"("registrationId");
CREATE INDEX "EmailOutbox_certificateId_idx" ON "EmailOutbox"("certificateId");
ALTER TABLE "EmailOutbox" ADD CONSTRAINT "EmailOutbox_registrationId_fkey"
  FOREIGN KEY ("registrationId") REFERENCES "Registration"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "EmailOutbox" ADD CONSTRAINT "EmailOutbox_certificateId_fkey"
  FOREIGN KEY ("certificateId") REFERENCES "Certificate"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE "EmailCampaign" (
  "id" UUID NOT NULL,
  "dedupeKey" VARCHAR(200) NOT NULL,
  "eventId" UUID NOT NULL,
  "kind" "EmailKind" NOT NULL,
  "scheduledStart" TIMESTAMPTZ(3),
  "cursorRegistrationId" UUID,
  "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "completedAt" TIMESTAMPTZ(3),
  CONSTRAINT "EmailCampaign_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "EmailCampaign_dedupeKey_key" ON "EmailCampaign"("dedupeKey");
CREATE INDEX "EmailCampaign_completedAt_createdAt_idx" ON "EmailCampaign"("completedAt", "createdAt");
CREATE INDEX "EmailCampaign_eventId_kind_scheduledStart_idx" ON "EmailCampaign"("eventId", "kind", "scheduledStart");
CREATE INDEX "Event_status_startsAt_idx" ON "Event"("status", "startsAt");
ALTER TABLE "EmailCampaign" ADD CONSTRAINT "EmailCampaign_eventId_fkey"
  FOREIGN KEY ("eventId") REFERENCES "Event"("id") ON DELETE CASCADE ON UPDATE CASCADE;

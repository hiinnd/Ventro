-- Additive only. Existing approvals and all historical records are preserved.
ALTER TYPE "ApprovalStatus" ADD VALUE 'INFORMATION_REQUIRED';
ALTER TYPE "ApprovalStatus" ADD VALUE 'SUSPENDED';
CREATE TYPE "OrganizationType" AS ENUM ('COMPANY', 'EDUCATIONAL_INSTITUTION', 'TRAINING_PROVIDER', 'NONPROFIT', 'COMMUNITY', 'OTHER');
CREATE TYPE "VerificationEvidenceKind" AS ENUM ('REGISTRATION', 'AUTHORIZATION', 'AFFILIATION');
ALTER TABLE "Organization"
 ADD COLUMN "organizationType" "OrganizationType",
 ADD COLUMN "legalName" VARCHAR(180) NOT NULL DEFAULT '',
 ADD COLUMN "countryCode" VARCHAR(2) NOT NULL DEFAULT '',
 ADD COLUMN "registrationNumber" VARCHAR(100) NOT NULL DEFAULT '',
 ADD COLUMN "affiliation" VARCHAR(300) NOT NULL DEFAULT '';
CREATE TABLE "OrganizationVerificationDocument" (
 "id" UUID NOT NULL,
 "organizationId" UUID NOT NULL,
 "kind" "VerificationEvidenceKind" NOT NULL,
 "digest" CHAR(64) NOT NULL,
 "byteSize" INTEGER NOT NULL,
 "encryptedData" BYTEA,
 "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
 "expiresAt" TIMESTAMPTZ(3) NOT NULL,
 "purgedAt" TIMESTAMPTZ(3),
 "purgeReason" VARCHAR(30),
 CONSTRAINT "OrganizationVerificationDocument_pkey" PRIMARY KEY ("id"),
 CONSTRAINT "OrganizationVerificationDocument_size_check" CHECK ("byteSize" > 0 AND "byteSize" <= 2097152),
 CONSTRAINT "OrganizationVerificationDocument_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE INDEX "OrganizationVerificationDocument_organizationId_kind_purgedAt_idx" ON "OrganizationVerificationDocument"("organizationId", "kind", "purgedAt");
CREATE INDEX "OrganizationVerificationDocument_expiresAt_purgedAt_idx" ON "OrganizationVerificationDocument"("expiresAt", "purgedAt");

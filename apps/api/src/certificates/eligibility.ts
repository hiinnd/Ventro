import { Prisma } from '../generated/prisma/client';

type Identifier = string | Prisma.Sql;
// The same persisted evidence governs issuance, workers, verification and Passport.
// Session IDs are compared as text so malformed historical JSON fails closed.
export function eligibleRegistrations(
  input: {
    templateId?: Identifier;
    registrationId?: Identifier;
    eventId?: Identifier;
    organizationId?: Identifier;
    userId?: string;
    existing?: boolean;
    publicOnly?: boolean;
  } = {},
) {
  return Prisma.sql`SELECT r."id", r."attendeeName", t."id" AS "templateId",
    e."id" AS "eventId", e."organizationId", e."title", t."learningHours"
    FROM "Registration" r JOIN "Event" e ON e."id" = r."eventId"
    JOIN "Organization" o ON o."id" = e."organizationId"
    JOIN "Ticket" k ON k."registrationId" = r."id"
    JOIN "CertificateTemplate" t ON t."eventId" = e."id" AND t."organizationId" = o."id"
    WHERE r."status" = 'CONFIRMED' AND k."revokedAt" IS NULL AND o."archivedAt" IS NULL
    AND e."endsAt" <= NOW()
    AND ${input.existing ? Prisma.sql`e."status" <> 'CANCELLED'` : Prisma.sql`e."status" = 'PUBLISHED' AND e."approvalStatus" = 'APPROVED' AND o."approvalStatus" = 'APPROVED' AND e."moderationBlockedAt" IS NULL AND t."active"`}
    AND (r."userId" IS NULL OR EXISTS (SELECT 1 FROM "User" u WHERE u."id" = r."userId" AND u."status" = 'ACTIVE' AND u."emailVerifiedAt" IS NOT NULL))
    AND (${input.templateId ? Prisma.sql`t."id" = ${input.templateId}::uuid` : Prisma.sql`true`})
    AND (${input.registrationId ? Prisma.sql`r."id" = ${input.registrationId}::uuid` : Prisma.sql`true`})
    AND (${input.eventId ? Prisma.sql`e."id" = ${input.eventId}::uuid` : Prisma.sql`true`})
    AND (${input.organizationId ? Prisma.sql`o."id" = ${input.organizationId}::uuid` : Prisma.sql`true`})
    AND (${input.userId ? Prisma.sql`r."userId" = ${input.userId}::uuid` : Prisma.sql`true`})
    AND (${input.publicOnly ? Prisma.sql`e."visibility" = 'PUBLIC' AND e."status" = 'PUBLISHED' AND e."approvalStatus" = 'APPROVED' AND o."approvalStatus" = 'APPROVED'` : Prisma.sql`true`})
    AND (NOT t."requiresEventCheckIn" OR EXISTS (SELECT 1 FROM "CheckIn" ci WHERE ci."ticketId" = k."id" AND ci."eventId" = e."id"))
    AND (EXISTS (SELECT 1 FROM "CheckIn" ci WHERE ci."ticketId" = k."id" AND ci."eventId" = e."id")
      OR EXISTS (SELECT 1 FROM "SessionAttendance" sa JOIN "EventSession" es ON es."id" = sa."sessionId" WHERE sa."ticketId" = k."id" AND es."eventId" = e."id"))
    AND (t."requiredSessionIds" IS NULL OR jsonb_typeof(t."requiredSessionIds") = 'array')
    AND NOT EXISTS (SELECT 1 FROM jsonb_array_elements(CASE WHEN jsonb_typeof(t."requiredSessionIds") = 'array' THEN t."requiredSessionIds" ELSE '[]'::jsonb END) required(value)
      WHERE jsonb_typeof(required.value) <> 'string' OR NOT EXISTS (
        SELECT 1 FROM "SessionAttendance" sa JOIN "EventSession" es ON es."id" = sa."sessionId"
        WHERE sa."ticketId" = k."id" AND es."eventId" = e."id" AND es."id"::text = (required.value #>> '{}')
      ))`;
}

// Caller aliases Certificate as c. No caller-supplied SQL identifiers are used.
export function validCertificate(publicOnly = false) {
  return Prisma.sql`c."status" = 'GENERATED' AND c."revokedAt" IS NULL
    AND c."issuedAt" IS NOT NULL AND c."pdfData" IS NOT NULL
    AND EXISTS (${eligibleRegistrations({
      templateId: Prisma.sql`c."templateId"`,
      registrationId: Prisma.sql`c."registrationId"`,
      eventId: Prisma.sql`c."eventId"`,
      organizationId: Prisma.sql`c."organizationId"`,
      existing: true,
      publicOnly,
    })})`;
}

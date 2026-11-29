import { z } from 'zod';

export const passportSettingsSchema = z
  .object({
    profileVisible: z.boolean(),
    eventsVisible: z.boolean(),
    certificatesVisible: z.boolean(),
    attendanceVisible: z.boolean(),
    learningHoursVisible: z.boolean(),
  })
  .strict();
export type PassportSettings = z.infer<typeof passportSettingsSchema>;
export const certificateSummarySchema = z.object({
  id: z.uuid(),
  verificationId: z.uuid(),
  recipientName: z.string(),
  eventTitle: z.string(),
  organizationName: z.string(),
  learningHours: z.number().finite().nonnegative(),
  status: z.enum(['PENDING', 'GENERATED', 'FAILED', 'REVOKED']),
  issuedAt: z.iso.datetime().nullable(),
  revokedAt: z.iso.datetime().nullable(),
  valid: z.boolean(),
});
export type CertificateSummary = z.infer<typeof certificateSummarySchema>;
export const certificateListSchema = z.object({
  items: z.array(certificateSummarySchema),
  nextCursor: z.uuid().nullable(),
});
export const certificateTemplateSchema = z.object({
  id: z.uuid(),
  eventId: z.uuid(),
  name: z.string(),
  body: z.string(),
  learningHours: z.number().finite().nonnegative(),
  requiresEventCheckIn: z.boolean(),
  requiredSessionIds: z.array(z.uuid()),
  active: z.boolean(),
});
export const certificateTemplatesSchema = z.object({ items: z.array(certificateTemplateSchema) });
export const certificateIssuedSchema = z.object({ queued: z.number().int().nonnegative() });
export const certificateRevokedSchema = z.object({
  id: z.uuid(),
  status: z.literal('REVOKED'),
  revokedAt: z.iso.datetime(),
});
export const certificateVerificationSchema = z.object({
  valid: z.boolean(),
  recipientName: z.string(),
  eventTitle: z.string(),
  organizationName: z.string(),
  issuedAt: z.iso.datetime().nullable(),
  revokedAt: z.iso.datetime().nullable(),
});
export const passportCertificateSchema = z.object({
  id: z.uuid(),
  eventTitle: z.string(),
  verificationId: z.uuid(),
  issuedAt: z.iso.datetime().nullable(),
  learningHours: z.number().finite().nonnegative(),
});
const passportBase = {
  slug: z.string().regex(/^[a-z0-9-]{1,80}$/),
  name: z.string(),
  certificates: z.array(passportCertificateSchema),
  completedEvents: z.array(z.object({ title: z.string(), completedAt: z.iso.datetime() })),
  attendance: z.array(z.object({ title: z.string(), checkedInAt: z.iso.datetime() })),
  completedEventsCount: z.number().int().nonnegative(),
  nextCertificateCursor: z.uuid().nullable(),
  nextAttendanceCursor: z.uuid().nullable(),
};
export const passportSchema = z.object({
  ...passportBase,
  settings: passportSettingsSchema,
  learningHours: z.number().finite().nonnegative(),
});
export type Passport = z.infer<typeof passportSchema>;
export const publicPassportSchema = z.object({
  ...passportBase,
  learningHours: z.number().finite().nonnegative().nullable(),
});

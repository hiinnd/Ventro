import { z } from 'zod';

export const notificationKindSchema = z.enum([
  'REGISTRATION_CONFIRMED',
  'TICKET_ISSUED',
  'EVENT_REMINDER',
  'EVENT_UPDATED',
  'EVENT_CANCELLED',
  'CERTIFICATE_ISSUED',
  'ORGANIZATION_INVITATION',
  'APPROVAL_REQUESTED',
  'APPROVAL_DECIDED',
]);
export const notificationPreferencesSchema = z
  .object({
    registrationEmail: z.boolean(),
    eventEmail: z.boolean(),
    certificateEmail: z.boolean(),
    invitationEmail: z.boolean(),
  })
  .strict();
export const notificationSchema = z.object({
  id: z.uuid(),
  organizationId: z.uuid().nullable(),
  eventId: z.uuid().nullable(),
  kind: notificationKindSchema,
  title: z.string(),
  body: z.string(),
  actionUrl: z.string(),
  readAt: z.iso.datetime().nullable(),
  emailedAt: z.iso.datetime().nullable(),
  createdAt: z.iso.datetime(),
});
export const notificationListSchema = z.object({
  items: z.array(notificationSchema),
  nextCursor: z.uuid().nullable(),
  unreadCount: z.number().int().nonnegative(),
  generatedAt: z.iso.datetime(),
});
export const deliveryHistorySchema = z.object({
  items: z.array(
    z.object({
      id: z.uuid(),
      kind: z.enum([
        'VERIFY_EMAIL',
        'PASSWORD_RESET',
        'PASSWORD_CHANGED',
        'ORGANIZATION_INVITE',
        'EVENT_NOTIFICATION',
        'EVENT_REMINDER',
        'EVENT_UPDATED',
        'EVENT_CANCELLED',
        'CERTIFICATE_NOTIFICATION',
        'APPROVAL_REQUESTED',
        'APPROVAL_DECIDED',
      ]),
      status: z.enum(['PENDING', 'PROCESSING', 'SENT', 'FAILED', 'CANCELLED']),
      attempts: z.number().int().nonnegative(),
      createdAt: z.iso.datetime(),
      sentAt: z.iso.datetime().nullable(),
      providerAcceptedAt: z.iso.datetime().nullable(),
      nextAttemptAt: z.iso.datetime(),
      expiresAt: z.iso.datetime(),
      lastFailureCode: z.string().nullable(),
    }),
  ),
  nextCursor: z.uuid().nullable(),
  retentionDays: z.literal(7),
});
export type NotificationPreferences = z.infer<typeof notificationPreferencesSchema>;

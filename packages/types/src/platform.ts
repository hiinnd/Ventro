import { z } from 'zod';
import { approvalStatusSchema } from './approvals';
const approvalFields = {
  approvalStatus: approvalStatusSchema,
  approvalVersion: z.number().int().nonnegative(),
  approvalRequestedAt: z.iso.datetime().nullable(),
  approvalReviewedAt: z.iso.datetime().nullable(),
  approvalReason: z.string(),
};
export const subscriptionPlanSchema = z.enum(['FREE', 'PRO', 'BUSINESS']);
export const subscriptionStateSchema = z.enum([
  'ACTIVE',
  'TRIALING',
  'PAST_DUE',
  'CANCELLED',
  'EXPIRED',
]);
export const reviewStateSchema = z.enum(['OPEN', 'IN_REVIEW', 'RESOLVED', 'DISMISSED']);
const date = z.iso.datetime();
const id = z.uuid();
export const subscriptionSchema = z.object({
  organizationId: id,
  plan: subscriptionPlanSchema,
  state: subscriptionStateSchema,
  endsAt: date.nullable(),
  revision: z.number().int().positive(),
  updatedAt: date,
});
const limits = z.object({
  publishedEvents: z.number().int().positive(),
  members: z.number().int().positive(),
  registrationsPerEvent: z.number().int().positive(),
});
const entitlements = z.object({
  registrationForms: z.literal(true),
  guestRegistration: z.literal(true),
  qrTicketing: z.literal(true),
  liveEngagement: z.literal(true),
  certificates: z.literal(true),
  eventPassport: z.literal(true),
  analytics: z.literal(true),
  attendeeExport: z.literal(true),
});
const list = <T extends z.ZodType>(row: T) =>
  z.object({
    items: z.array(row),
    total: z.number().int().nonnegative(),
    page: z.number().int().positive(),
    pageSize: z.literal(25),
  });
export const billingOverviewSchema = z.object({
  subscription: subscriptionSchema.nullable(),
  plan: subscriptionPlanSchema,
  limits,
  entitlements,
  catalog: z.object({ FREE: limits, PRO: limits, BUSINESS: limits }),
  usage: z.object({
    members: z.number().int().nonnegative(),
    publishedEvents: z.number().int().nonnegative(),
  }),
  history: list(
    z.object({
      id,
      plan: subscriptionPlanSchema,
      state: subscriptionStateSchema,
      endsAt: date.nullable(),
      reason: z.string(),
      revision: z.number().int().positive(),
      createdAt: date,
    }),
  ),
  paymentsEnabled: z.literal(false),
  provider: z.null(),
  source: z.literal('MANUAL'),
});
export const platformStatisticsSchema = z.object({
  users: z.number().int().nonnegative(),
  activeUsers: z.number().int().nonnegative(),
  organizations: z.number().int().nonnegative(),
  publishedEvents: z.number().int().nonnegative(),
  registrations: z.number().int().nonnegative(),
  checkIns: z.number().int().nonnegative(),
  openReports: z.number().int().nonnegative(),
  openSupport: z.number().int().nonnegative(),
  grants: z.number().int().nonnegative(),
  paymentsEnabled: z.literal(false),
});
export const supportRequestSchema = z.object({
  id,
  userId: id,
  subject: z.string(),
  message: z.string(),
  state: reviewStateSchema,
  response: z.string(),
  createdAt: date,
  updatedAt: date,
});
export const supportListSchema = list(supportRequestSchema);
export const platformListSchemas = {
  users: list(
    z.object({
      id,
      email: z.email(),
      name: z.string(),
      status: z.enum(['ACTIVE', 'DISABLED']),
      platformRole: z.enum(['USER', 'PLATFORM_ADMIN']),
      emailVerifiedAt: date.nullable(),
      createdAt: date,
    }),
  ),
  organizations: list(
    z.object({
      ...approvalFields,
      description: z.string(),
      website: z.string(),
      contactEmail: z.string(),
      members: z.array(
        z.object({
          user: z.object({
            id,
            name: z.string(),
            email: z.email(),
            status: z.string(),
            platformRole: z.string(),
            emailVerifiedAt: date.nullable(),
            createdAt: date,
          }),
        }),
      ),
      id,
      name: z.string(),
      slug: z.string(),
      archivedAt: date.nullable(),
      effectivePlan: subscriptionPlanSchema,
      createdAt: date,
      subscription: subscriptionSchema.nullable(),
      _count: z.object({ members: z.number(), events: z.number() }),
    }),
  ),
  events: list(
    z.object({
      ...approvalFields,
      description: z.string(),
      startsAt: date.nullable(),
      endsAt: date.nullable(),
      timezone: z.string(),
      locationType: z.string(),
      venue: z.string(),
      onlineUrl: z.string(),
      capacity: z.number().nullable(),
      visibility: z.string(),
      organization: z.object({
        name: z.string(),
        approvalStatus: approvalStatusSchema,
        contactEmail: z.string(),
        website: z.string(),
        archivedAt: date.nullable(),
      }),
      category: z.object({ name: z.string() }).nullable(),
      publishedAt: date.nullable(),
      _count: z.object({ registrations: z.number(), reports: z.number() }),
      speakers: z.array(z.object({ name: z.string(), title: z.string() })),
      media: z.array(z.object({ digest: z.string() })),
      sessions: z.array(
        z.object({ title: z.string(), description: z.string(), startsAt: date, endsAt: date }),
      ),
      registrationForm: z
        .object({
          fields: z.array(z.object({ label: z.string(), type: z.string(), required: z.boolean() })),
        })
        .nullable(),
      id,
      title: z.string(),
      slug: z.string(),
      status: z.enum(['DRAFT', 'PUBLISHED', 'UNPUBLISHED', 'CANCELLED']),
      organizationId: id,
      moderationBlockedAt: date.nullable(),
      moderationReason: z.string(),
      createdAt: date,
    }),
  ),
  reports: list(
    z.object({
      id,
      userId: id,
      eventId: id,
      reason: z.string(),
      state: reviewStateSchema,
      reviewNote: z.string(),
      createdAt: date,
      updatedAt: date,
      event: z.object({
        title: z.string(),
        slug: z.string(),
        status: z.string(),
        organizationId: id,
        organization: z.object({ name: z.string() }),
      }),
    }),
  ),
  support: supportListSchema,
  audit: list(
    z.object({
      id,
      actorId: id.nullable(),
      organizationId: id.nullable(),
      action: z.string(),
      createdAt: date,
      requestId: z.string().nullable(),
    }),
  ),
};
export type BillingOverview = z.infer<typeof billingOverviewSchema>;
export type PlatformResource = keyof typeof platformListSchemas | 'subscriptions';

import { z } from 'zod';

export const planLimitsSchema = z
  .object({
    publishedEvents: z.number().int().min(1).max(10000),
    members: z.number().int().min(1).max(250),
    registrationsPerEvent: z.number().int().min(1).max(1000000),
  })
  .strict();
export const planCatalogSchema = z
  .object({
    FREE: planLimitsSchema,
    PRO: planLimitsSchema,
    BUSINESS: planLimitsSchema,
  })
  .strict()
  .superRefine((catalog, ctx) => {
    for (const key of ['publishedEvents', 'members', 'registrationsPerEvent'] as const)
      if (catalog.FREE[key] > catalog.PRO[key] || catalog.PRO[key] > catalog.BUSINESS[key])
        ctx.addIssue({
          code: 'custom',
          path: [key],
          message: 'Plan quotas must not decrease for higher plans',
        });
  });
export const defaultPlanCatalog = {
  FREE: { publishedEvents: 10, members: 25, registrationsPerEvent: 500 },
  PRO: { publishedEvents: 100, members: 100, registrationsPerEvent: 5000 },
  BUSINESS: { publishedEvents: 1000, members: 250, registrationsPerEvent: 1000000 },
};
export type Plan = keyof typeof defaultPlanCatalog;
export function effectivePlan(
  subscription: { plan: Plan; state: string; endsAt: Date | null } | null,
  now = new Date(),
): Plan {
  if (!subscription || subscription.plan === 'FREE') return 'FREE';
  if (!['ACTIVE', 'TRIALING', 'CANCELLED'].includes(subscription.state)) return 'FREE';
  if (!subscription.endsAt || !Number.isFinite(+subscription.endsAt) || subscription.endsAt <= now)
    return 'FREE';
  return subscription.plan;
}
// All existing product features remain available on every foundation plan.
export const coreEntitlements = {
  registrationForms: true,
  guestRegistration: true,
  qrTicketing: true,
  liveEngagement: true,
  certificates: true,
  eventPassport: true,
  analytics: true,
  attendeeExport: true,
} as const;

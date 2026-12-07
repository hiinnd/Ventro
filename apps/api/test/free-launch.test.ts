import { createRequire } from 'node:module';
import { describe, expect, it } from 'vitest';
import type { BillingService as BillingServiceType } from '../src/billing/billing.service';

const compiled = createRequire(import.meta.url);
const { BillingService } = compiled('../dist/billing/billing.service.js') as {
  BillingService: typeof BillingServiceType;
};

function setup(publishedEvents: number, registrations: number) {
  const config = {
    get: (key: string) =>
      key === 'MONETIZATION_ENABLED'
        ? false
        : {
            FREE: { publishedEvents: 1, members: 1, registrationsPerEvent: 1 },
          },
  };
  const tx = {
    organizationSubscription: {
      findUnique: async () => ({
        plan: 'PRO',
        state: 'ACTIVE',
        endsAt: new Date(Date.now() + 86400000),
      }),
    },
    event: { count: async () => publishedEvents },
    registration: { count: async () => registrations },
    organizationMember: { count: async () => 1 },
  };
  return { billing: new BillingService(config as never), tx: tx as never };
}

describe('free launch limits', () => {
  it('ignores historical paid grants and legacy plan limits while retaining safety quotas', async () => {
    const { billing, tx } = setup(99, 4999);
    const policy = await billing.policy(tx, 'org');
    expect(policy.plan).toBe('FREE');
    expect(policy.limits).toEqual({
      publishedEvents: 100,
      members: 25,
      registrationsPerEvent: 5000,
    });
    await expect(billing.assertPublish(tx, 'org')).resolves.toBeUndefined();
    await expect(billing.assertRegistration(tx, 'org', 'event')).resolves.toBeUndefined();
  });
  it('still enforces bounded publication and registration quotas', async () => {
    const { billing, tx } = setup(100, 5000);
    await expect(billing.assertPublish(tx, 'org')).rejects.toThrow();
    await expect(billing.assertRegistration(tx, 'org', 'event')).rejects.toThrow();
  });
});

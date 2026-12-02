import { describe, expect, it } from 'vitest';
import {
  effectivePlan,
  defaultPlanCatalog,
  planCatalogSchema,
} from '../src/billing/billing.policy';
const now = new Date('2026-12-02T12:00:00.000Z');
describe('foundation access expiry and quota configuration', () => {
  it('expires grants at the exact boundary without requiring a background job', () => {
    for (const state of ['ACTIVE', 'TRIALING', 'CANCELLED']) {
      expect(effectivePlan({ plan: 'PRO', state, endsAt: new Date(+now + 1) }, now)).toBe('PRO');
      expect(effectivePlan({ plan: 'PRO', state, endsAt: now }, now)).toBe('FREE');
    }
  });
  it('fails closed for absent, invalid, past due and expired grants', () => {
    expect(effectivePlan(null, now)).toBe('FREE');
    for (const state of ['PAST_DUE', 'EXPIRED', 'UNKNOWN'])
      expect(effectivePlan({ plan: 'BUSINESS', state, endsAt: new Date(+now + 10000) }, now)).toBe(
        'FREE',
      );
    expect(effectivePlan({ plan: 'PRO', state: 'ACTIVE', endsAt: null }, now)).toBe('FREE');
    expect(effectivePlan({ plan: 'PRO', state: 'ACTIVE', endsAt: new Date('invalid') }, now)).toBe(
      'FREE',
    );
  });
  it('rejects incomplete, inverted and out-of-range catalogs without enabling payment configuration', () => {
    expect(planCatalogSchema.safeParse(defaultPlanCatalog).success).toBe(true);
    expect(planCatalogSchema.safeParse({ FREE: defaultPlanCatalog.FREE }).success).toBe(false);
    expect(
      planCatalogSchema.safeParse({
        ...defaultPlanCatalog,
        PRO: { ...defaultPlanCatalog.PRO, members: 1 },
      }).success,
    ).toBe(false);
    expect(
      planCatalogSchema.safeParse({
        ...defaultPlanCatalog,
        BUSINESS: { ...defaultPlanCatalog.BUSINESS, members: 251 },
      }).success,
    ).toBe(false);
    expect(
      planCatalogSchema.safeParse({ ...defaultPlanCatalog, paymentsEnabled: true }).success,
    ).toBe(false);
  });
});

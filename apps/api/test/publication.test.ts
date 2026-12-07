import { createRequire } from 'node:module';
import { describe, it, expect } from 'vitest';
import type { PublicationRow } from '../src/events/publication';
const compiled = createRequire(import.meta.url);
const { validateEventPublication } = compiled(
  '../dist/events/publication.js',
) as typeof import('../src/events/publication');
const { approvedPublicationWhere } = compiled(
  '../dist/organizations/approval.policy.js',
) as typeof import('../src/organizations/approval.policy');

const valid = () =>
  ({
    title: 'Training',
    description: 'Practical training',
    categoryId: 'category',
    startsAt: new Date(Date.now() + 86400000),
    endsAt: new Date(Date.now() + 90000000),
    registrationDeadline: null,
    sessions: [],
    locationType: 'VENUE',
    venue: 'Amman',
    visibility: 'PUBLIC',
    capacity: 20,
    timezone: 'Asia/Amman',
    onlineUrl: '',
  }) as unknown as PublicationRow;

describe('immediate publication policy', () => {
  it('requires published, unblocked events from approved active organizations without event review', () => {
    expect(approvedPublicationWhere).toEqual({
      status: 'PUBLISHED',
      moderationBlockedAt: null,
      organization: { archivedAt: null, approvalStatus: { in: ['APPROVED'] } },
    });
  });
  it.each(['PUBLIC', 'PRIVATE'] as const)('accepts valid %s events', (visibility) => {
    expect(() => validateEventPublication({ ...valid(), visibility })).not.toThrow();
  });
  it.each([
    { title: ' ' },
    { description: '' },
    { categoryId: null },
    { capacity: 0 },
    { capacity: -1 },
    { capacity: 1.5 },
    { timezone: 'Not/AZone' },
    { visibility: 'OTHER' },
    { venue: '' },
    { locationType: 'ONLINE', onlineUrl: 'http://example.test' },
    { locationType: 'ONLINE', onlineUrl: 'https://user:password@example.test' },
    { locationType: 'ONLINE', onlineUrl: 'invalid' },
    { endsAt: new Date(0) },
    { registrationDeadline: new Date(Date.now() + 100000000) },
  ])('rejects invalid publication information: %j', (change) => {
    expect(() => validateEventPublication({ ...valid(), ...change } as PublicationRow)).toThrow();
  });
});

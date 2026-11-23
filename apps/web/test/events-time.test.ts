import { describe, expect, it } from 'vitest';
import { eventLocalTime, eventInstant } from '../src/lib/events-time';
import { checkInReceiptSchema } from '@ventro/types';
import { safeLoginDestination } from '../src/lib/auth/routes';
describe('connected event boundaries', () => {
  it('round trips event wall time independently of browser timezone', () => {
    for (const zone of ['Asia/Amman', 'UTC', 'America/New_York']) {
      const iso = '2026-11-24T12:30:00.000Z';
      expect(eventInstant(eventLocalTime(iso, zone), zone)).toBe(iso);
    }
    expect(() => eventInstant('', 'Asia/Amman')).toThrow();
    expect(() => eventInstant('2026-03-08T02:30', 'America/New_York')).toThrow();
  });
  it('accepts the persisted named-attendee scan receipt', () => {
    expect(
      checkInReceiptSchema.parse({
        status: 'CONFIRMED',
        scope: 'EVENT',
        attendee: 'حضور تجريبي',
        checkedInAt: '2026-11-24T12:30:00.000Z',
      }).attendee,
    ).toBe('حضور تجريبي');
  });
  it('retains localized participant login destinations without opening redirects', () => {
    for (const locale of ['en', 'ar'] as const)
      for (const page of ['tickets', 'registrations', 'certificates'])
        expect(safeLoginDestination('/' + locale + '/' + page, locale)).toBe(
          '/' + locale + '/' + page,
        );
    expect(safeLoginDestination('/en/tickets?next=https://evil.test', 'en')).toBe('/en/account');
  });
});

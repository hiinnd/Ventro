import { createRequire } from 'node:module';
import { describe, expect, it } from 'vitest';
const compiled = createRequire(import.meta.url);
const { TicketingService } = compiled(
  '../dist/ticketing/ticketing.service.js',
) as typeof import('../dist/ticketing/ticketing.service.js');

async function download(locale: string, revoked = false, name?: string) {
  const ticket = {
    id: '11111111-1111-4111-8111-111111111111',
    credential: '22222222-2222-4222-8222-222222222222',
    revokedAt: revoked ? new Date() : null,
    registration: {
      locale,
      attendeeName: name ?? (locale === 'ar' ? 'أحمد عبد الرحمن VENTRO 2026' : 'Alex Morgan'),
      event: { title: locale === 'ar' ? 'ورشة التصميم VENTRO 2026' : 'Design workshop' },
    },
  };
  let where: unknown;
  const tx = {
    ticket: {
      findFirst: async (query: { where: unknown }) => {
        where = query.where;
        return ticket;
      },
    },
  };
  const service = new TicketingService(
    {} as never,
    {
      withVerifiedActor: async (_auth: unknown, action: (db: typeof tx) => unknown) => action(tx),
    } as never,
    {} as never,
  );
  const buffer = await service.download({ user: { id: 'account-owner' } } as never, ticket.id);
  expect(where).toEqual({ id: ticket.id, registration: { userId: 'account-owner' } });
  expect(buffer.subarray(0, 4).toString()).toBe('%PDF');
  return buffer.toString('latin1');
}

describe('owned ticket PDF text and QR preservation', () => {
  it.each(['en', 'ar'])('produces a downloadable ticket with a QR image: %s', async (locale) => {
    const pdf = await download(locale);
    expect(pdf).toContain('/Subtype /Image');
    expect(pdf.includes('IBMPlexSansArabic')).toBe(locale === 'ar');
  });
  it('embeds the existing Arabic font for Arabic names in an English registration', async () => {
    expect(await download('en', false, 'أحمد VENTRO')).toContain('IBMPlexSansArabic');
  });
  it('omits the QR image from a revoked owned ticket', async () => {
    const active = await download('ar');
    const revoked = await download('ar', true);
    expect(active.match(/\/Subtype \/Image/g)?.length).toBeGreaterThan(
      revoked.match(/\/Subtype \/Image/g)?.length ?? 0,
    );
    expect(revoked).toContain('/Subtype /Image'); // Official VENTRO logo remains visible.
  });
});

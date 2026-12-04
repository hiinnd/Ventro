import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { randomUUID } from 'node:crypto';
import { expect, test, type Page } from '@playwright/test';
import type { PrismaClient } from '../../../api/src/generated/prisma/client';
test.skip(
  !process.env.DATABASE_URL?.includes('/ventro_phase2_it_'),
  'Requires the owned browser harness',
);
const api = createRequire(resolve('../api/package.json'));
const { PrismaService } = api('./dist/database/prisma.service.js'),
  { ConfigService } = api('@nestjs/config'),
  { validateEnvironment } = api('./dist/config/environment.js');
const run = 'security-ui-' + randomUUID(),
  password = 'Security browser regression passphrase';
const markup = '</script><script data-security-probe>window.__securityProbe=true</script>';
const headers = { Origin: 'http://127.0.0.1:3032', 'X-Ventro-CSRF': '1' };
let db: PrismaClient & { onModuleDestroy(): Promise<void> }, passwordHash: string;
test.beforeAll(async () => {
  const url = new URL(process.env.DATABASE_URL!);
  if (
    !['127.0.0.1', 'localhost'].includes(url.hostname) ||
    !/^\/ventro_phase2_it_[a-f0-9]{32}$/.test(url.pathname)
  )
    throw Error('Owned local fixture database required');
  db = new PrismaService(new ConfigService(validateEnvironment(process.env)));
  const { hash, argon2id } = api('argon2');
  passwordHash = await hash(password, { type: argon2id });
});
test.afterAll(async () => {
  await db?.onModuleDestroy();
});
async function noReferrer(page: Page) {
  const path = '/api/health?security-probe=' + randomUUID();
  const outgoing = page.waitForRequest(
    (request) =>
      new URL(request.url()).pathname === '/api/health' &&
      request.url().includes('security-probe='),
  );
  await page.evaluate((path) => fetch(path).then((response) => response.status), path);
  if ((await outgoing).headers().referer)
    throw Error('A capability-bearing document emitted a Referer');
}
for (const locale of ['en', 'ar'] as const)
  test(
    'security: escaped profile data, private capability referrers and revocation: ' + locale,
    async ({ page, browser }) => {
      test.setTimeout(180000);
      const t = (en: string, ar: string) => (locale === 'ar' ? ar : en);
      await page.setViewportSize({ width: locale === 'ar' ? 390 : 1280, height: 900 });
      const user = await db.user.create({
        data: {
          email: run + '-' + locale + '@example.test',
          name: markup,
          passwordHash,
          locale,
          emailVerifiedAt: new Date(),
        },
      });
      const org = await db.organization.create({
        data: {
          approvalStatus: 'APPROVED', // Previously reviewed isolated fixture; normal API creations remain unapproved.

          name: 'Security browser ' + locale,
          slug: run + '-' + locale,
          members: { create: { userId: user.id, role: 'OWNER' } },
        },
      });
      const event = await db.event.create({
        data: {
          approvalStatus: 'APPROVED', // Previously reviewed isolated fixture; normal API creations remain unapproved.

          organizationId: org.id,
          title: 'Security event ' + locale,
          slug: run + '-event-' + locale,
          status: 'PUBLISHED',
          visibility: 'PUBLIC',
          venue: 'Amman',
          startsAt: new Date(Date.now() + 86400000),
          endsAt: new Date(Date.now() + 90000000),
          registrationForm: { create: { status: 'PUBLISHED' } },
        },
      });
      expect(
        (
          await page.request.post('/api/auth/login', {
            headers,
            data: { email: user.email, password },
          })
        ).status(),
      ).toBe(200);
      await page.goto('/' + locale + '/account');
      await expect(
        page.getByRole('textbox', { name: t('Full name', 'الاسم الكامل'), exact: true }),
      ).toHaveValue(markup);
      expect(
        await page.evaluate(
          () => (window as typeof window & { __securityProbe?: boolean }).__securityProbe,
        ),
      ).toBeUndefined();
      expect(await page.locator('script[data-security-probe]').count()).toBe(0);
      const cookies = await page.context().cookies();
      expect(cookies.find((cookie) => cookie.name === 'ventro_session')?.httpOnly).toBe(true);
      const guestContext = await browser.newContext({
        baseURL: 'http://127.0.0.1:3032',
        viewport: { width: locale === 'ar' ? 390 : 1280, height: 900 },
      });
      try {
        const response = await guestContext.request.post(
          `/api/registrations/events/${event.slug}/registrations`,
          {
            headers,
            data: {
              registrationType: 'GUEST',
              guestName: 'Security guest ' + locale,
              guestEmail: run + '-guest-' + locale + '@example.test',
              locale,
              answers: {},
            },
          },
        );
        expect(response.status()).toBe(201);
        const registration = (await response.json()) as { id: string; confirmationToken: string };
        const ticket = await db.ticket.findUniqueOrThrow({
          where: { registrationId: registration.id },
        });
        const guest = await guestContext.newPage();
        const leakedReferrers: string[] = [];
        guest.on('request', (request) => {
          if (request.headers().referer?.includes('token='))
            leakedReferrers.push(new URL(request.url()).pathname);
        });
        const confirmation = await guest.goto(
          '/' +
            locale +
            '/registrations/confirmation?id=' +
            registration.id +
            '&token=' +
            registration.confirmationToken,
        );
        expect(confirmation?.headers()['referrer-policy']).toBe('no-referrer');
        await noReferrer(guest);
        const viewed = await guest.goto(
          '/' + locale + '/guest-tickets/' + ticket.id + '?token=' + registration.confirmationToken,
        );
        expect(viewed?.headers()['referrer-policy']).toBe('no-referrer');
        await expect(guest.getByRole('heading', { name: event.title, exact: true })).toBeVisible();
        await noReferrer(guest);
        const downloaded = await guest.request.get(
          '/api/registrations/guest-tickets/' +
            ticket.id +
            '/download?token=' +
            registration.confirmationToken,
        );
        expect(downloaded.status()).toBe(200);
        expect(downloaded.headers()['referrer-policy']).toBe('no-referrer');
        expect(
          (
            await page.request.post(
              `/api/registrations/organizations/${org.id}/tickets/${ticket.id}/revoke`,
              { headers, data: {} },
            )
          ).status(),
        ).toBe(200);
        expect(
          (
            await guest.request.get(
              '/api/registrations/guest-tickets/' +
                ticket.id +
                '?token=' +
                registration.confirmationToken,
            )
          ).status(),
        ).toBe(404);
        await guest.reload();
        await expect(
          guest.getByRole('heading', {
            name: t('Ticket link unavailable', 'رابط التذكرة غير متاح'),
            exact: true,
          }),
        ).toBeVisible();
        await expect(
          guest.getByText('Security guest ' + locale, { exact: true }),
        ).not.toBeVisible();
        // Include font/resource preloads, not just fetches after hydration.
        expect(leakedReferrers).toEqual([]);
      } finally {
        await guestContext.close();
      }
    },
  );

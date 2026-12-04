import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { randomUUID } from 'node:crypto';
import { test, expect } from '@playwright/test';
test.skip(
  !process.env.DATABASE_URL?.includes('/ventro_phase2_it_'),
  'Requires an isolated Phase 2 browser database',
);
const run = 'ticket-checkin-' + randomUUID();
const apiRequire = createRequire(resolve('../api/package.json'));
const { PrismaService } = apiRequire('./dist/database/prisma.service.js');
const { ConfigService } = apiRequire('@nestjs/config');
const { validateEnvironment } = apiRequire('./dist/config/environment.js');
let db: InstanceType<typeof PrismaService>;
let owner: { id: string; email: string };
let organizationId: string;
const password = 'Local integration browser passphrase 2026';
test.beforeAll(async () => {
  apiRequire('dotenv').config({ path: resolve('../../.env'), quiet: true });
  const url = new URL(process.env.DATABASE_URL!);
  if (
    !['127.0.0.1', 'localhost'].includes(url.hostname) ||
    !url.pathname.startsWith('/ventro_phase2_it_')
  )
    throw new Error('Dedicated Phase 2 test database required');
  db = new PrismaService(new ConfigService(validateEnvironment(process.env)));
  const { hash, argon2id } = apiRequire('argon2');
  owner = await db.user.create({
    data: {
      email: run + '@example.test',
      name: 'Integration owner',
      passwordHash: await hash(password, { type: argon2id }),
      emailVerifiedAt: new Date(),
    },
  });
  const org = await db.organization.create({
    data: {
      approvalStatus: 'APPROVED', // Previously reviewed isolated fixture; normal API creations remain unapproved.

      name: 'Integration QA',
      slug: run,
      members: { create: { userId: owner.id, role: 'OWNER' } },
    },
  });
  organizationId = org.id;
});
test.afterAll(async () => {
  if (organizationId) await db.organization.delete({ where: { id: organizationId } });
  if (owner) await db.user.delete({ where: { id: owner.id } });
  await db?.onModuleDestroy();
});

for (const locale of ['en', 'ar'] as const) {
  test(
    'existing check-in controls persist scans and release camera resources: ' + locale,
    async ({ page, request, context }) => {
      test.setTimeout(120000);
      const t = (en: string, ar: string) => (locale === 'ar' ? ar : en);
      if (locale === 'ar') await page.setViewportSize({ width: 390, height: 844 });
      await page.addInitScript(() => {
        const state = {
          stops: 0,
          opens: 0,
          deferred: false,
          resolve: undefined as (() => void) | undefined,
        };
        Object.assign(window, { __ventroCamera: state });
        Object.defineProperty(window, 'BarcodeDetector', {
          configurable: true,
          value: class {
            async detect() {
              return [];
            }
          },
        });
        Object.defineProperty(HTMLMediaElement.prototype, 'play', {
          configurable: true,
          value: async () => {},
        });
        Object.defineProperty(navigator.mediaDevices, 'getUserMedia', {
          configurable: true,
          value: async () => {
            state.opens++;
            return new Promise<MediaStream>((resolve) => {
              const create = () => {
                const canvas = document.createElement('canvas');
                canvas.width = 20;
                canvas.height = 20;
                canvas.getContext('2d')!.fillRect(0, 0, 20, 20);
                const media = canvas.captureStream();
                for (const track of media.getTracks()) {
                  const stop = track.stop.bind(track);
                  track.stop = () => {
                    state.stops++;
                    stop();
                  };
                }
                resolve(media);
              };
              if (state.deferred) state.resolve = create;
              else create();
            });
          },
        });
      });
      const first = await db.event.create({
        data: {
          approvalStatus: 'APPROVED', // Previously reviewed isolated fixture; normal API creations remain unapproved.

          organizationId,
          title: 'Check-in ' + locale,
          slug: run + '-' + locale,
          status: 'PUBLISHED',
          visibility: 'PUBLIC',
        },
      });
      const second = await db.event.create({
        data: {
          approvalStatus: 'APPROVED', // Previously reviewed isolated fixture; normal API creations remain unapproved.

          organizationId,
          title: 'Other check-in ' + locale,
          slug: run + '-other-' + locale,
          status: 'PUBLISHED',
          visibility: 'PUBLIC',
        },
      });
      const registration = await db.registration.create({
        data: {
          eventId: first.id,
          attendeeName: 'Check-in browser guest',
          attendeeEmail: run + '-' + locale + '@example.test',
        },
      });
      const ticket = await db.ticket.create({
        data: {
          registrationId: registration.id,
          credential: randomUUID(),
          tokenHash: randomUUID().replaceAll('-', '') + randomUUID().replaceAll('-', ''),
        },
      });
      const loggedIn = await request.post('/api/auth/login', {
        headers: { Origin: process.env.AUTH_APP_URL!, 'X-Ventro-CSRF': '1' },
        data: { email: owner.email, password },
      });
      expect(loggedIn.status()).toBe(200);
      await context.addCookies((await request.storageState()).cookies);
      const dashboard = '/' + locale + '/organizations/' + organizationId + '/dashboard';
      await page.goto(dashboard + '/attendees');
      const select = page.getByRole('combobox', {
        name: t('Select event', 'اختر فعالية'),
        exact: true,
      });
      await select.selectOption(first.id);
      const input = page.getByPlaceholder(t('Paste ticket QR credential', 'ألصق معرّف QR للتذكرة'), {
        exact: true,
      });
      const submit = page.getByRole('button', {
        name: t('Verify check-in', 'تحقق من الدخول'),
        exact: true,
      });
      await input.fill('ventro:ticket:' + ticket.credential);
      await submit.click();
      await expect(
        page.getByRole('status').filter({ hasText: t('Check-in confirmed', 'تم تأكيد الدخول') }),
      ).toBeVisible();
      expect(await db.checkIn.count({ where: { ticketId: ticket.id } })).toBe(1);
      await input.fill(ticket.credential);
      await submit.click();
      await expect(
        page.getByRole('status').filter({ hasText: t('already used', 'مستخدمة مسبقًا') }),
      ).toBeVisible();
      await input.fill(randomUUID());
      const invalidScan = page.waitForResponse(
        (response) =>
          response.request().method() === 'POST' && response.url().endsWith('/check-in/scan'),
      );
      await submit.click();
      expect((await invalidScan).status()).toBe(404);
      await expect(
        page
          .getByRole('status')
          .filter({ hasText: t('could not be checked in', 'تعذر تسجيل دخول') }),
      ).toBeVisible();
      const start = page.getByRole('button', {
        name: t('Scan with camera', 'المسح بالكاميرا'),
        exact: true,
      });
      const stop = page.getByRole('button', {
        name: t('Stop camera', 'إيقاف الكاميرا'),
        exact: true,
      });
      const state = () =>
        page.evaluate(
          () =>
            (window as unknown as { __ventroCamera: { stops: number; opens: number } })
              .__ventroCamera,
        );
      await start.click();
      await expect.poll(async () => (await state()).opens).toBe(1);
      await start.click();
      await expect.poll(async () => (await state()).stops).toBe(1);
      await select.selectOption(second.id);
      await expect.poll(async () => (await state()).stops).toBe(2);
      expect(
        await page.locator('video').evaluate((video: HTMLVideoElement) => video.srcObject === null),
      ).toBe(true);
      await page.evaluate(() => {
        (window as unknown as { __ventroCamera: { deferred: boolean } }).__ventroCamera.deferred =
          true;
      });
      await start.click();
      await expect.poll(async () => (await state()).opens).toBe(3);
      await stop.click();
      await page.evaluate(() => {
        (
          window as unknown as { __ventroCamera: { resolve?: () => void } }
        ).__ventroCamera.resolve?.();
      });
      await expect.poll(async () => (await state()).stops).toBe(3);
      expect(
        await page.locator('video').evaluate((video: HTMLVideoElement) => video.srcObject === null),
      ).toBe(true);
      await page.evaluate(() => {
        (window as unknown as { __ventroCamera: { deferred: boolean } }).__ventroCamera.deferred =
          false;
      });
      await start.click();
      await expect.poll(async () => (await state()).opens).toBe(4);
      if (locale === 'ar') await page.setViewportSize({ width: 1440, height: 900 });
      await page
        .locator('a[href="' + dashboard + '/events"]')
        .first()
        .click();
      await expect(page).toHaveURL(dashboard + '/events');
      await expect.poll(async () => (await state()).stops).toBe(4);
    },
  );
}

import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { randomUUID } from 'node:crypto';
import { test, expect } from '@playwright/test';
test.skip(
  !process.env.DATABASE_URL?.includes('/ventro_phase2_it_'),
  'Requires an isolated Phase 2 browser database',
);
const run = 'phase2-' + randomUUID();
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
for (const locale of ['en', 'ar'] as const)
  test(
    'persisted guest registration, ticket and BFF scan: ' + locale,
    async ({ page, request, context }) => {
      const category = await db.eventCategory.upsert({
        where: { organizationId_name: { organizationId, name: 'QA' } },
        create: { organizationId, name: 'QA' },
        update: {},
      });
      const event = await db.event.create({
        data: {
          approvalStatus: 'APPROVED', // Previously reviewed isolated fixture; normal API creations remain unapproved.

          organizationId,
          categoryId: category.id,
          slug: run + '-' + locale,
          title: 'Live integration ' + locale,
          description: 'Persisted integration fixture',
          status: 'PUBLISHED',
          visibility: 'PUBLIC',
          venue: 'Amman',
          startsAt: new Date(Date.now() + 86400000),
          endsAt: new Date(Date.now() + 172800000),
          registrationForm: { create: { status: 'PUBLISHED' } },
        },
      });
      await page.goto('/' + locale + '/events/' + event.slug);
      await page
        .getByRole('textbox', {
          name: locale === 'en' ? 'Full name *' : 'الاسم الكامل *',
          exact: true,
        })
        .fill('Guest ' + locale);
      await page
        .getByRole('textbox', {
          name: locale === 'en' ? 'Email address *' : 'البريد الإلكتروني *',
          exact: true,
        })
        .fill(run + '-' + locale + '@example.test');
      await page
        .getByRole('button', {
          name: locale === 'en' ? 'Confirm registration' : 'تأكيد التسجيل',
          exact: true,
        })
        .click();
      await expect(page).toHaveURL(/registrations\/confirmation\?/);
      await expect(page.getByRole('heading', { level: 1 })).toContainText(
        locale === 'en' ? 'confirmed' : 'تأكيد',
      );
      const registration = await db.registration.findUniqueOrThrow({
        where: {
          eventId_attendeeEmail: {
            eventId: event.id,
            attendeeEmail: run + '-' + locale + '@example.test',
          },
        },
        include: { ticket: true },
      });
      const token = new URL(page.url()).searchParams.get('token')!;
      await page.goto(
        '/' + locale + '/guest-tickets/' + registration.ticket!.id + '?token=' + token,
      );
      await expect(
        page.getByRole('img', {
          name: locale === 'en' ? 'QR code for event check-in' : 'رمز QR للدخول إلى الفعالية',
        }),
      ).toHaveAttribute('src', /^data:image/);
      await expect(page.getByText(event.title, { exact: true })).toBeVisible();
      const login = await request.post('/api/auth/login', {
        headers: { 'X-Ventro-CSRF': '1', Origin: new URL(page.url()).origin },
        data: { email: owner.email, password },
      });
      expect(login.ok()).toBe(true);
      await context.addCookies(await request.storageState().then((state) => state.cookies));
      await page.goto('/' + locale + '/organizations/' + organizationId + '/dashboard/attendees');
      await page.getByRole('combobox').last().selectOption(event.id);
      await page
        .getByPlaceholder(locale === 'en' ? 'Paste ticket QR credential' : 'ألصق معرّف QR للتذكرة')
        .fill(registration.ticket!.credential);
      const scanResponse = page.waitForResponse(
        (response) =>
          response.url().includes('/check-in/scan') && response.request().method() === 'POST',
      );
      await page
        .getByRole('button', {
          name: locale === 'en' ? 'Verify check-in' : 'تحقق من الدخول',
          exact: true,
        })
        .click();
      const result = await scanResponse;
      await expect(
        page
          .getByRole('status')
          .filter({ hasText: locale === 'en' ? 'Check-in confirmed at' : 'تم تأكيد الدخول في' }),
      ).toBeVisible();
      expect(result.status()).toBe(200);
      expect((await result.json()).attendee).toBe('Guest ' + locale);
      expect(await db.checkIn.count({ where: { ticketId: registration.ticket!.id } })).toBe(1);
      const duplicate = await request.post(
        '/api/organizations/' + organizationId + '/events/' + event.id + '/check-in/scan',
        {
          headers: { 'X-Ventro-CSRF': '1', Origin: new URL(page.url()).origin },
          data: { credential: registration.ticket!.credential },
        },
      );
      expect(duplicate.status()).toBe(409);
      await page.goto('/' + locale + '/organizations/' + organizationId + '/dashboard/attendees');
      await page.getByRole('combobox').last().selectOption(event.id);
      await expect(
        page.locator('#organizer-main').getByText('Guest ' + locale, { exact: false }),
      ).toBeVisible();
    },
  );
for (const locale of ['en', 'ar'] as const)
  test(
    'builder, paged export and persisted Passport: ' + locale,
    async ({ page, request, context }) => {
      test.setTimeout(150000);
      const origin = String(test.info().project.use.baseURL);
      const login = await request.post('/api/auth/login', {
        headers: { 'X-Ventro-CSRF': '1', Origin: origin },
        data: { email: owner.email, password },
      });
      expect(login.ok()).toBe(true);
      await context.addCookies((await request.storageState()).cookies);
      await page.goto('/' + locale + '/organizations/' + organizationId + '/dashboard/events');
      await page
        .getByRole('button', {
          name: locale === 'en' ? 'Create event' : 'إنشاء فعالية',
          exact: true,
        })
        .first()
        .click();
      const dialog = page.getByRole('dialog');
      const title = 'Saved venue ' + locale;
      await dialog.getByLabel(locale === 'en' ? 'Title' : 'العنوان', { exact: true }).fill(title);
      await dialog
        .getByRole('button', { name: locale === 'en' ? 'Continue' : 'متابعة', exact: true })
        .click();
      await dialog.locator('.dash-builder-steps button').nth(2).click();
      await dialog
        .getByRole('button', { name: locale === 'en' ? 'Add session' : 'إضافة جلسة', exact: true })
        .click();
      await expect(dialog).toBeVisible();
      await dialog
        .getByRole('button', { name: locale === 'en' ? 'Remove' : 'حذف', exact: true })
        .last()
        .click();
      await dialog.locator('.dash-builder-steps button').nth(1).click();
      await dialog
        .getByRole('textbox', { name: locale === 'en' ? 'Venue' : 'المكان', exact: true })
        .fill('Amman QA');
      await dialog
        .getByLabel(locale === 'en' ? 'Starts' : 'يبدأ', { exact: true })
        .fill('2026-12-24T12:00');
      await dialog
        .getByLabel(locale === 'en' ? 'Ends' : 'ينتهي', { exact: true })
        .fill('2026-12-24T14:00');
      await dialog
        .getByRole('button', { name: locale === 'en' ? 'Save draft' : 'حفظ المسودة', exact: true })
        .click();
      await expect(dialog.getByRole('status')).toContainText(
        locale === 'en' ? 'Draft saved' : 'تم حفظ',
      );
      const saved = await db.event.findFirstOrThrow({ where: { organizationId, title } });
      expect(saved.venue).toBe('Amman QA');
      expect(saved.startsAt.toISOString()).toBe('2026-12-24T09:00:00.000Z');
      await dialog
        .getByRole('button', {
          name: locale === 'en' ? 'Close builder' : 'إغلاق المنشئ',
          exact: true,
        })
        .click();
      await db.registration.createMany({
        data: Array.from({ length: 31 }, (_, index) => ({
          eventId: saved.id,
          attendeeEmail: run + '-csv-' + locale + '-' + index + '@example.test',
          attendeeName: index === 0 ? '=2+2' : 'Export ' + index,
          createdAt: new Date(Date.now() + index),
        })),
      });
      await db.event.createMany({
        data: Array.from({ length: 26 }, (_, index) => ({
          organizationId,
          slug: run + '-later-' + locale + '-' + index,
          title: 'Later ' + index,
        })),
      });
      await page.goto(
        '/' + locale + '/organizations/' + organizationId + '/dashboard/registrations',
      );
      await page
        .getByRole('combobox', {
          name: locale === 'en' ? 'Select event' : 'اختر الفعالية',
          exact: true,
        })
        .selectOption(saved.id);
      await expect(page.getByText('Export 30', { exact: true })).toBeVisible();
      const downloaded = page.waitForEvent('download');
      await page
        .getByRole('button', { name: locale === 'en' ? 'Export CSV' : 'تصدير CSV', exact: true })
        .click();
      const download = await downloaded;
      const { readFileSync } = await import('node:fs');
      const csv = readFileSync((await download.path())!, 'utf8');
      expect(csv.trim().split(/\r?\n/)).toHaveLength(32);
      expect(csv).toContain("'=2+2");
      await db.registrationForm.create({
        data: {
          eventId: saved.id,
          fields: { create: { key: 'first', label: 'First form ' + locale, type: 'TEXT' } },
        },
      });
      const other = await db.event.findUniqueOrThrow({
        where: { slug: run + '-later-' + locale + '-0' },
      });
      await db.registrationForm.create({
        data: {
          eventId: other.id,
          fields: { create: { key: 'second', label: 'Second form ' + locale, type: 'TEXT' } },
        },
      });
      await page
        .getByRole('button', {
          name: locale === 'en' ? 'Form builder' : 'منشئ النموذج',
          exact: true,
        })
        .click();
      const labelInput = page.getByPlaceholder(locale === 'en' ? 'Field label' : 'تسمية الحقل', {
        exact: true,
      });
      await expect(labelInput).toHaveValue('First form ' + locale);
      await page
        .getByRole('combobox', {
          name: locale === 'en' ? 'Select event' : 'اختر الفعالية',
          exact: true,
        })
        .selectOption(other.id);
      await expect(labelInput).toHaveValue('Second form ' + locale);
      await labelInput.fill('Updated second form ' + locale);
      const schemaResponse = page.waitForResponse(
        (response) =>
          response.url().includes('/registration-form') && response.request().method() === 'POST',
      );
      await page
        .getByRole('button', {
          name: locale === 'en' ? 'Save form schema' : 'حفظ مخطط النموذج',
          exact: true,
        })
        .click();
      expect((await schemaResponse).status()).toBe(201);
      await expect
        .poll(
          async () =>
            (
              await db.registrationForm.findUnique({
                where: { eventId: other.id },
                include: { fields: true },
              })
            )?.fields[0]?.label,
        )
        .toBe('Updated second form ' + locale);
      await page.goto('/' + locale + '/certificates');
      const profile = page.getByRole('checkbox', {
        name: locale === 'en' ? 'profile Visible' : 'إظهار الملف',
        exact: true,
      });
      await expect(page.getByRole('checkbox')).toHaveCount(5);
      await profile.check();
      await page
        .getByRole('button', {
          name: locale === 'en' ? 'Save visibility' : 'حفظ الخصوصية',
          exact: true,
        })
        .click();
      await expect
        .poll(
          async () =>
            (
              await db.passportVisibilitySettings.findFirst({
                where: { passport: { userId: owner.id } },
              })
            )?.profileVisible,
        )
        .toBe(true);
      await page.reload();
      await expect(profile).toBeChecked();
    },
  );

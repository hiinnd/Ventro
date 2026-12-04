import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { readFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import {
  test,
  expect,
  request as playwrightRequest,
  type Page,
  type APIRequestContext,
} from '@playwright/test';
import type { PrismaClient } from '../../../api/src/generated/prisma/client';

test.skip(
  !process.env.DATABASE_URL?.includes('/ventro_phase2_it_'),
  'Requires the isolated browser harness',
);
test.use({ actionTimeout: 20000 });
const api = createRequire(resolve('../api/package.json'));
const { PrismaService } = api('./dist/database/prisma.service.js');
const { ConfigService } = api('@nestjs/config');
const { validateEnvironment } = api('./dist/config/environment.js');
const run = 'event-ui-' + randomUUID();
const password = 'Event workflow browser passphrase 2026';
let db: PrismaClient & { onModuleDestroy(): Promise<void> };
let owner: { id: string; email: string };
let reviewer: { id: string; email: string };
let reviewRequest: APIRequestContext;
const organizations: Record<string, string> = {};
const participants: Record<string, { id: string; email: string }> = {};
const headers = () => ({ Origin: process.env.AUTH_APP_URL!, 'X-Ventro-CSRF': '1' });

test.beforeAll(async () => {
  const database = new URL(process.env.DATABASE_URL!);
  if (
    !['127.0.0.1', 'localhost'].includes(database.hostname) ||
    !/^\/ventro_phase2_it_[a-f0-9]{32}$/.test(database.pathname)
  )
    throw Error('Dedicated local database required');
  db = new PrismaService(new ConfigService(validateEnvironment(process.env)));
  const { hash, argon2id } = api('argon2');
  const passwordHash = await hash(password, { type: argon2id });
  owner = await db.user.create({
    data: {
      email: run + '-owner@example.test',
      name: 'Event workflow owner',
      passwordHash,
      emailVerifiedAt: new Date(),
    },
  });
  reviewer = await db.user.create({
    data: {
      email: run + '-reviewer@example.test',
      name: 'Workflow reviewer',
      passwordHash,
      emailVerifiedAt: new Date(),
      platformRole: 'PLATFORM_ADMIN',
    },
  });
  reviewRequest = await playwrightRequest.newContext({ baseURL: process.env.AUTH_APP_URL });
  expect(
    (
      await reviewRequest.post('/api/auth/login', {
        headers: headers(),
        data: { email: reviewer.email, password },
      })
    ).status(),
  ).toBe(200);
  for (const locale of ['en', 'ar']) {
    participants[locale] = await db.user.create({
      data: {
        email: run + '-' + locale + '@example.test',
        name: 'Workflow participant ' + locale,
        locale,
        passwordHash,
        emailVerifiedAt: new Date(),
      },
    });
    const org = await db.organization.create({
      data: {
        approvalStatus: 'APPROVED', // Previously reviewed isolated fixture; normal API creations remain unapproved.

        name: 'Workflow ' + locale,
        slug: run + '-' + locale,
        members: { create: { userId: owner.id, role: 'OWNER' } },
      },
    });
    organizations[locale] = org.id;
  }
});
test.afterAll(async () => {
  await reviewRequest?.dispose();
  for (const id of Object.values(organizations)) await db.organization.delete({ where: { id } });
  for (const actor of [owner, reviewer, ...Object.values(participants)].filter(Boolean))
    await db.user.delete({ where: { id: actor.id } });
  await db?.onModuleDestroy();
});
async function approveEvent(id: string, ownerRequest: APIRequestContext) {
  let event = await db.event.findUniqueOrThrow({ where: { id } });
  if (event.approvalStatus !== 'PENDING') {
    expect(
      (
        await ownerRequest.post(
          '/api/organizations/' + event.organizationId + '/events/' + id + '/publish',
          { headers: headers(), data: {} },
        )
      ).status(),
    ).toBe(200);
    event = await db.event.findUniqueOrThrow({ where: { id } });
  }
  expect(
    (
      await reviewRequest.patch('/api/platform/events/' + id + '/approval', {
        headers: headers(),
        data: {
          decision: 'APPROVE',
          version: event.approvalVersion,
          confirmed: true,
          reason: 'Existing workflow fixture reviewed before publication',
        },
      })
    ).status(),
  ).toBe(200);
}
async function login(page: Page, locale: string, email: string, next: string) {
  await page.goto('/' + locale + '/login?next=' + encodeURIComponent(next));
  await page
    .getByRole('textbox', {
      name: locale === 'en' ? 'Email address' : 'البريد الإلكتروني',
      exact: true,
    })
    .fill(email);
  await page.getByLabel(locale === 'en' ? /^Password\b/ : /^كلمة المرور/).fill(password);
  await page
    .getByRole('button', { name: locale === 'en' ? 'Sign in' : 'تسجيل الدخول', exact: true })
    .click();
  await expect(page).toHaveURL(next);
}
async function ticketLink(request: APIRequestContext, address: string) {
  for (let i = 0; i < 60; i++) {
    const result = (await (
      await request.get(
        'http://127.0.0.1:8025/api/v1/search?query=' + encodeURIComponent('to:' + address),
      )
    ).json()) as { messages: { ID: string }[] };
    for (const message of result.messages) {
      const detail = (await (
        await request.get('http://127.0.0.1:8025/api/v1/message/' + message.ID)
      ).json()) as { Text: string };
      const link = detail.Text.split(/\s+/).find(
        (part) => /^https?:\/\//.test(part) && part.includes('/guest-tickets/'),
      );
      if (link) return link;
    }
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  throw Error('Guest ticket email was not delivered to Mailpit');
}

for (const locale of ['en', 'ar'] as const) {
  test(
    'organizer, guest and account workflow preserves real persistence and eligibility: ' + locale,
    async ({ page, browser, request }) => {
      test.setTimeout(240000);
      const t = (en: string, ar: string) => (locale === 'en' ? en : ar);
      const org = organizations[locale]!;
      const participant = participants[locale]!;
      const dashboard = '/' + locale + '/organizations/' + org + '/dashboard';
      if (locale === 'ar') await page.setViewportSize({ width: 390, height: 844 });
      await page.addInitScript(
        (theme) => localStorage.setItem('theme', theme),
        locale === 'ar' ? 'dark' : 'light',
      );
      await login(page, locale, owner.email, dashboard + '/events');
      await page
        .getByRole('button', { name: t('Create event', 'إنشاء فعالية'), exact: true })
        .first()
        .click();
      const dialog = page.getByRole('dialog');
      const title = 'Complete workflow ' + locale;
      await dialog.getByLabel(t('Title', 'العنوان'), { exact: true }).fill(title);
      await dialog
        .getByLabel(t('Description', 'الوصف'), { exact: true })
        .fill('A persisted event workflow');
      await dialog.getByLabel(t('Category', 'الفئة'), { exact: true }).fill('Workflow');
      await dialog.getByRole('combobox').selectOption('PUBLIC');
      const sharp = api('sharp');
      const image = await sharp({
        create: { width: 64, height: 36, channels: 4, background: '#101b35' },
      })
        .png()
        .toBuffer();
      await dialog
        .getByLabel(t('Cover image', 'صورة الغلاف'), { exact: true })
        .setInputFiles({ name: 'cover.png', mimeType: 'image/png', buffer: image });
      await expect(dialog.getByRole('status')).toContainText(t('Cover uploaded', 'تم رفع الغلاف'));
      await dialog
        .getByRole('button', { name: t('Save draft', 'حفظ المسودة'), exact: true })
        .click();
      await expect(dialog.getByRole('status')).toContainText(t('Draft saved', 'تم حفظ المسودة'));
      const draft = await db.event.findFirstOrThrow({ where: { organizationId: org, title } });
      expect(draft.startsAt).toBeNull();
      expect((await request.get('/api/events/' + draft.slug)).status()).toBe(404);
      const starts = new Date(Date.now() + 7 * 86400000).toISOString().slice(0, 16);
      const ends = new Date(Date.now() + 7 * 86400000 + 7200000).toISOString().slice(0, 16);
      const deadline = new Date(Date.now() + 6 * 86400000).toISOString().slice(0, 16);
      await dialog.locator('.dash-builder-steps button').nth(1).click();
      await dialog.getByLabel(t('Venue', 'المكان'), { exact: true }).fill('Amman');
      await dialog.getByLabel(t('Time zone', 'المنطقة الزمنية'), { exact: true }).fill('UTC');
      await dialog.getByLabel(t('Starts', 'يبدأ'), { exact: true }).fill(starts);
      await dialog.getByLabel(t('Ends', 'ينتهي'), { exact: true }).fill(ends);
      await dialog
        .getByLabel(t('Capacity (optional)', 'السعة (اختياري)'), { exact: true })
        .fill('2');
      await dialog
        .getByLabel(t('Registration deadline (optional)', 'آخر موعد للتسجيل (اختياري)'), {
          exact: true,
        })
        .fill(deadline);
      await dialog.locator('.dash-builder-steps button').nth(2).click();
      for (const name of ['First speaker', 'Second speaker']) {
        await dialog
          .getByRole('button', { name: t('Add speaker', 'إضافة متحدث'), exact: true })
          .click();
        await dialog.getByPlaceholder(t('Name', 'الاسم'), { exact: true }).last().fill(name);
      }
      await dialog
        .getByRole('button', { name: t('Add session', 'إضافة جلسة'), exact: true })
        .click();
      await dialog
        .getByPlaceholder(t('Session title', 'عنوان الجلسة'), { exact: true })
        .fill('Opening');
      await dialog.locator('input[type="datetime-local"]').nth(0).fill(starts);
      await dialog.locator('input[type="datetime-local"]').nth(1).fill(ends);
      await dialog.getByRole('combobox').selectOption('1');
      await dialog
        .getByRole('button', { name: t('Remove', 'حذف'), exact: true })
        .first()
        .click();
      const savingSchedule = page.waitForResponse(
        (response) =>
          response.request().method() === 'PATCH' && response.url().endsWith('/events/' + draft.id),
      );
      await dialog
        .getByRole('button', { name: t('Save draft', 'حفظ المسودة'), exact: true })
        .click();
      expect((await savingSchedule).status()).toBe(200);
      await expect(dialog.getByRole('status')).toContainText(t('Draft saved', 'تم حفظ المسودة'));
      const saved = await db.event.findUniqueOrThrow({
        where: { id: draft.id },
        include: { speakers: true, sessions: true },
      });
      expect(saved.startsAt!.toISOString()).toBe(starts + ':00.000Z');
      expect(saved.speakers[0]!.name).toBe('Second speaker');
      expect(saved.sessions[0]!.speakerId).toBe(saved.speakers[0]!.id);
      await dialog.getByPlaceholder(t('Name', 'الاسم'), { exact: true }).fill('Updated speaker');
      await dialog.locator('.dash-builder-steps button').nth(3).click();
      page.once('dialog', (confirmation) => confirmation.accept());
      await dialog
        .getByRole('button', { name: t('Submit for review', 'إرسال للمراجعة'), exact: true })
        .click();
      await expect(dialog.getByRole('status')).toContainText(
        t('Sent for administrator review.', 'تم الإرسال لمراجعة الإدارة.'),
      );
      await approveEvent(draft.id, page.request);
      expect((await db.eventSpeaker.findFirstOrThrow({ where: { eventId: draft.id } })).id).toBe(
        saved.speakers[0]!.id,
      );
      await dialog
        .getByRole('button', { name: t('Close builder', 'إغلاق المنشئ'), exact: true })
        .click();
      await page.goto(dashboard + '/registrations');
      await page
        .getByRole('combobox', { name: t('Select event', 'اختر الفعالية'), exact: true })
        .selectOption(draft.id);
      await page
        .getByRole('button', { name: t('Form builder', 'منشئ النموذج'), exact: true })
        .click();
      const labels = {
        experience: t('Experience level', 'مستوى الخبرة'),
        email: t('Work email', 'بريد العمل'),
        number: t('Number', 'العدد'),
        consent: t('Optional consent', 'موافقة اختيارية'),
      };
      const beginner = t('Beginner', 'مبتدئ'),
        expert = t('Expert', 'خبير');
      for (const definition of [
        { key: 'experience', label: labels.experience, type: 'SELECT', required: true },
        { key: 'work_email', label: labels.email, type: 'EMAIL', required: true },
        { key: 'number', label: labels.number, type: 'NUMBER', required: true },
        { key: 'consent', label: labels.consent, type: 'CONSENT', required: false },
      ]) {
        await page.getByRole('button', { name: t('Add field', 'إضافة حقل'), exact: true }).click();
        const row = page.locator('article.dash-event-card').last();
        await row.getByLabel('Field label', { exact: true }).fill(definition.label);
        const key = row.getByLabel('Field key', { exact: true });
        await key.fill('');
        await key.pressSequentially(definition.key);
        await expect(key).toHaveValue(definition.key);
        await row.getByRole('combobox').first().selectOption(definition.type);
        if (definition.required) await row.getByRole('checkbox').check();
        if (definition.type === 'SELECT')
          await row.getByLabel('Options', { exact: true }).fill(beginner + ', ' + expert);
        if (definition.key === 'work_email') {
          await row.getByRole('combobox').last().selectOption('experience');
          await row.getByLabel('Conditional value', { exact: true }).fill(expert);
        }
      }
      await page
        .getByRole('button', { name: t('Publish form', 'نشر النموذج'), exact: true })
        .click();
      await expect(
        page.getByRole('status').filter({ hasText: t('Form published', 'تم نشر النموذج') }),
      ).toBeVisible();
      await approveEvent(draft.id, page.request);
      const guestContext = await browser.newContext({
        baseURL: process.env.AUTH_APP_URL,
        viewport: { width: locale === 'ar' ? 390 : 1440, height: 900 },
      });
      const accountContext = await browser.newContext({ baseURL: process.env.AUTH_APP_URL });
      try {
        const guestPage = await guestContext.newPage(),
          accountPage = await accountContext.newPage();
        const guestEmail = run + '-guest-' + locale + '@example.test';
        const guestName = '=Workflow Guest ' + locale;
        const eventPath = '/' + locale + '/events/' + draft.slug;
        await guestPage.goto(eventPath);
        await guestPage
          .getByRole('textbox', { name: t('Full name *', 'الاسم الكامل *'), exact: true })
          .fill(guestName);
        await guestPage
          .getByRole('textbox', { name: t('Email address *', 'البريد الإلكتروني *'), exact: true })
          .fill(guestEmail);
        await guestPage
          .getByRole('combobox', { name: labels.experience + ' *', exact: true })
          .selectOption(expert);
        await guestPage
          .getByRole('textbox', { name: labels.email + ' *', exact: true })
          .fill('hidden@example.test');
        await guestPage
          .getByRole('combobox', { name: labels.experience + ' *', exact: true })
          .selectOption(beginner);
        await expect(
          guestPage.getByRole('textbox', { name: labels.email + ' *', exact: true }),
        ).toHaveCount(0);
        const number = guestPage.getByRole('spinbutton', {
          name: labels.number + ' *',
          exact: true,
        });
        await number.fill('2');
        await number.fill('');
        await guestPage
          .getByRole('button', { name: t('Confirm registration', 'تأكيد التسجيل'), exact: true })
          .click();
        await expect(guestPage.getByRole('status')).toBeVisible();
        expect(await db.registration.count({ where: { eventId: draft.id } })).toBe(0);
        await number.fill('0');
        await guestPage
          .getByRole('button', { name: t('Confirm registration', 'تأكيد التسجيل'), exact: true })
          .click();
        await expect(guestPage).toHaveURL(/registrations\/confirmation\?/);
        const confirmationUrl = guestPage.url();
        const registration = await db.registration.findUniqueOrThrow({
          where: { eventId_attendeeEmail: { eventId: draft.id, attendeeEmail: guestEmail } },
          include: { ticket: true, answers: { include: { formField: true } } },
        });
        expect(registration.userId).toBeNull();
        await expect(guestPage.getByRole('heading', { level: 1 })).toHaveText(
          t('Your registration is confirmed', 'تم تأكيد تسجيلك'),
        );
        const confirmationToken = new URL(confirmationUrl).searchParams.get('token');
        expect(confirmationToken).toMatch(/^[a-f0-9]{64}$/);
        const guestReceiptPath =
          '/api/registrations/registrations/' +
          registration.id +
          '/receipt?token=' +
          confirmationToken;
        expect((await guestPage.request.get(guestReceiptPath)).status()).toBe(200);
        expect(registration.answers.map((a) => a.formField.key)).not.toContain('work_email');
        expect(registration.answers.find((a) => a.formField.key === 'consent')?.value).toBe(false);
        const emailedLink = await ticketLink(request, guestEmail);
        expect(new URL(emailedLink).origin).toBe(process.env.AUTH_APP_URL);
        await guestPage.goto(emailedLink);
        await expect(
          guestPage.getByRole('img', {
            name: t('QR code for event check-in', 'رمز QR للدخول إلى الفعالية'),
          }),
        ).toHaveAttribute('src', /^data:image/);
        const download = guestPage.waitForEvent('download');
        await guestPage
          .getByRole('link', { name: t('Download ticket PDF', 'تنزيل التذكرة PDF'), exact: true })
          .click();
        const guestDownload = await download;
        expect(await guestDownload.failure()).toBeNull();
        const ticketPdf = await readFile((await guestDownload.path())!);
        expect(ticketPdf.subarray(0, 4).toString()).toBe('%PDF');
        await login(accountPage, locale, participant.email, '/' + locale + '/account');
        await accountPage.goto(eventPath);
        await accountPage
          .getByRole('radio', { name: locale === 'en' ? /VENTRO Account/ : /حساب VENTRO/ })
          .check();
        await accountPage
          .getByRole('combobox', { name: labels.experience + ' *', exact: true })
          .selectOption(expert);
        await accountPage
          .getByRole('textbox', { name: labels.email + ' *', exact: true })
          .fill(participant.email);
        await accountPage
          .getByRole('spinbutton', { name: labels.number + ' *', exact: true })
          .fill('0');
        await accountPage
          .getByRole('button', { name: t('Confirm registration', 'تأكيد التسجيل'), exact: true })
          .click();
        await expect(accountPage).toHaveURL(/registrations\/confirmation\?/);
        await accountPage
          .getByRole('link', { name: t('View my registrations', 'عرض تسجيلاتي'), exact: true })
          .click();
        await expect(accountPage.getByRole('heading', { name: title, exact: true })).toBeVisible();
        await accountPage.goto('/' + locale + '/tickets');
        await expect(
          accountPage.getByRole('img', {
            name: t('QR code for event check-in', 'رمز QR للدخول إلى الفعالية'),
          }),
        ).toHaveAttribute('src', /^data:image/);
        expect(
          (
            await accountPage.request.get(
              '/api/registrations/organizations/' + org + '/events/' + draft.id + '/registrations',
            )
          ).status(),
        ).toBe(403);
        await page.goto(dashboard + '/registrations');
        await page
          .getByRole('combobox', { name: t('Select event', 'اختر الفعالية'), exact: true })
          .selectOption(draft.id);
        await page
          .getByPlaceholder(t('Search name or email', 'ابحث بالاسم أو البريد'), { exact: true })
          .fill('Workflow Guest');
        await page
          .getByRole('combobox', { name: t('Registration status', 'حالة التسجيل'), exact: true })
          .selectOption('CONFIRMED');
        await expect(page.locator('tbody tr')).toHaveCount(1);
        const csvDownload = page.waitForEvent('download');
        await page.getByRole('button', { name: t('Export CSV', 'تصدير CSV'), exact: true }).click();
        const exported = await csvDownload;
        const csv = await readFile((await exported.path())!, 'utf8');
        expect(csv).toContain(guestEmail);
        expect(csv).not.toContain(participant.email);
        expect(csv).toContain('"\'=Workflow Guest');
        await page.goto(dashboard + '/events');
        await page
          .locator('article.dash-event-card')
          .filter({ has: page.getByRole('heading', { name: title, exact: true }) })
          .getByRole('button')
          .click();
        await dialog.locator('.dash-builder-steps button').nth(3).click();
        await dialog
          .getByRole('button', { name: t('Unpublish', 'إلغاء النشر'), exact: true })
          .click();
        await expect
          .poll(async () => (await db.event.findUniqueOrThrow({ where: { id: draft.id } })).status)
          .toBe('UNPUBLISHED');
        expect((await request.get('/api/events/' + draft.slug)).status()).toBe(404);
        page.once('dialog', (confirmation) => confirmation.accept());
        await dialog
          .getByRole('button', { name: t('Submit for review', 'إرسال للمراجعة'), exact: true })
          .click();
        await expect(dialog.getByRole('status')).toContainText(
          t('Sent for administrator review.', 'تم الإرسال لمراجعة الإدارة.'),
        );
        await approveEvent(draft.id, page.request);
        const accountRegistration = await db.registration.findUniqueOrThrow({
          where: { eventId_userId: { eventId: draft.id, userId: participant.id } },
          include: { ticket: true },
        });
        const scanned = await page.request.post(
          '/api/organizations/' + org + '/events/' + draft.id + '/check-in/scan',
          { headers: headers(), data: { credential: accountRegistration.ticket!.credential } },
        );
        expect(scanned.status()).toBe(200);
        await db.$transaction([
          db.event.update({
            where: { id: draft.id },
            data: {
              startsAt: new Date(Date.now() - 7200000),
              endsAt: new Date(Date.now() - 3600000),
              registrationDeadline: new Date(Date.now() - 10800000),
            },
          }),
          db.eventSession.updateMany({
            where: { eventId: draft.id },
            data: {
              startsAt: new Date(Date.now() - 7200000),
              endsAt: new Date(Date.now() - 3600000),
            },
          }),
        ]);
        const template = await page.request.post(
          '/api/certificates/organizations/' +
            org +
            '/events/' +
            draft.id +
            '/certificate-templates',
          {
            headers: headers(),
            data: { name: 'Workflow certificate', learningHours: 2, requiresEventCheckIn: true },
          },
        );
        expect(template.status()).toBe(201);
        const templateId = (await template.json()).id as string;
        expect(
          (
            await page.request.post(
              '/api/certificates/organizations/' +
                org +
                '/events/' +
                draft.id +
                '/certificate-templates/' +
                templateId +
                '/issue',
              { headers: headers(), data: {} },
            )
          ).status(),
        ).toBe(200);
        await expect
          .poll(
            async () =>
              await db.certificate.count({
                where: { registrationId: accountRegistration.id, status: 'GENERATED' },
              }),
            { timeout: 30000 },
          )
          .toBe(1);
        const certificate = await db.certificate.findFirstOrThrow({
          where: { registrationId: accountRegistration.id, status: 'GENERATED' },
        });
        const pdf = await accountPage.request.get(
          '/api/certificates/certificates/' + certificate.id + '/download',
        );
        expect(pdf.status()).toBe(200);
        expect(pdf.headers()['content-type']).toContain('application/pdf');
        expect((await pdf.body()).subarray(0, 4).toString()).toBe('%PDF');
        await accountPage.goto('/' + locale + '/certificates');
        const verifiedCertificates = accountPage.locator('.dash-panel').filter({
          has: accountPage.getByRole('heading', {
            name: t('Verified certificates', 'الشهادات الموثقة'),
            exact: true,
          }),
        });
        const verification = verifiedCertificates.getByRole('link', {
          name: t('Verify', 'تحقق'),
          exact: true,
        });
        await expect(verification).toBeVisible();
        await expect(verification).toHaveAttribute(
          'href',
          '/' + locale + '/certificates/verify/' + certificate.verificationId,
        );
        await verification.click();
        await expect(accountPage).toHaveURL(
          '/' + locale + '/certificates/verify/' + certificate.verificationId,
        );
        const proof = accountPage.getByRole('main').filter({
          has: accountPage.getByRole('heading', {
            name: t('Valid certificate', 'شهادة صالحة'),
            exact: true,
          }),
        });
        await expect(proof.getByText(title, { exact: false })).toBeVisible();
        await dialog
          .getByRole('button', { name: t('Cancel event', 'إلغاء الفعالية'), exact: true })
          .click();
        await expect
          .poll(
            async () =>
              await db.registration.count({ where: { eventId: draft.id, status: 'CANCELLED' } }),
          )
          .toBe(2);
        await guestPage.reload();
        await expect(
          guestPage.getByRole('heading', {
            name: t('Ticket link unavailable', 'رابط التذكرة غير متاح'),
            exact: true,
          }),
        ).toBeVisible();
        expect(
          (
            await guestPage.request.get(
              '/api/registrations/guest-tickets/' +
                registration.ticket!.id +
                '?token=' +
                new URL(emailedLink).searchParams.get('token'),
            )
          ).status(),
        ).toBe(404);
        // Cancellation revokes both guest ticket and confirmation capabilities.
        expect((await guestPage.request.get(guestReceiptPath)).status()).toBe(404);
        // Next may already have streamed HTTP200 before rendering notFound().
        await guestPage.goto(confirmationUrl);
        await expect(guestPage.getByRole('heading', { level: 1 })).toHaveText('404');
        await expect(guestPage.getByText(guestName, { exact: true })).not.toBeVisible();
        await accountPage.goto('/' + locale + '/registrations');
        await expect(accountPage.getByText(/CANCELLED/)).toBeVisible();
        expect(
          await accountPage.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
        ).toBe(true);
      } finally {
        await guestContext.close();
        await accountContext.close();
      }
    },
  );

  test('existing form builder publishes an identity-only form: ' + locale, async ({ page }) => {
    const t = (en: string, ar: string) => (locale === 'en' ? en : ar);
    const org = organizations[locale]!;
    const category = await db.eventCategory.upsert({
      where: { organizationId_name: { organizationId: org, name: 'Identity' } },
      create: { organizationId: org, name: 'Identity' },
      update: {},
    });
    const row = await db.event.create({
      data: {
        approvalStatus: 'APPROVED', // Previously reviewed isolated fixture; normal API creations remain unapproved.

        organizationId: org,
        categoryId: category.id,
        title: 'Identity only ' + locale,
        slug: run + '-identity-' + locale,
        description: 'Identity registration',
        status: 'PUBLISHED',
        visibility: 'PUBLIC',
        venue: 'Amman',
        startsAt: new Date(Date.now() + 86400000),
        endsAt: new Date(Date.now() + 90000000),
      },
    });
    await login(
      page,
      locale,
      owner.email,
      '/' + locale + '/organizations/' + org + '/dashboard/registrations',
    );
    await page
      .getByRole('combobox', { name: t('Select event', 'اختر الفعالية'), exact: true })
      .selectOption(row.id);
    await page
      .getByRole('button', { name: t('Form builder', 'منشئ النموذج'), exact: true })
      .click();
    await page.getByRole('button', { name: t('Publish form', 'نشر النموذج'), exact: true }).click();
    await expect(
      page.getByRole('status').filter({ hasText: t('Form published', 'تم نشر النموذج') }),
    ).toBeVisible();
    expect(
      (
        await db.registrationForm.findUniqueOrThrow({
          where: { eventId: row.id },
          include: { fields: true },
        })
      ).fields,
    ).toHaveLength(0);
    await page.goto('/' + locale + '/events/' + row.slug);
    await page
      .getByRole('textbox', { name: t('Full name *', 'الاسم الكامل *'), exact: true })
      .fill('Identity guest');
    await page
      .getByRole('textbox', { name: t('Email address *', 'البريد الإلكتروني *'), exact: true })
      .fill(run + '-identity-' + locale + '@example.test');
    await page
      .getByRole('button', { name: t('Confirm registration', 'تأكيد التسجيل'), exact: true })
      .click();
    await expect(page).toHaveURL(/registrations\/confirmation\?/);
  });
}

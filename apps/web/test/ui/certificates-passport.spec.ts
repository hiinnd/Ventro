import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { readFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { expect, test, type Page, type APIRequestContext } from '@playwright/test';
import axe from 'axe-core';
import type { PrismaClient } from '../../../api/src/generated/prisma/client';

test.skip(
  !process.env.DATABASE_URL?.includes('/ventro_phase2_it_'),
  'Requires an owned certificate browser database',
);
test.use({ actionTimeout: 20000 });
const api = createRequire(resolve('../api/package.json'));
const { PrismaService } = api('./dist/database/prisma.service.js');
const { ConfigService } = api('@nestjs/config');
const { validateEnvironment } = api('./dist/config/environment.js');
const run = 'certificate-browser-' + randomUUID(),
  password = 'Certificate browser passphrase 2026';
let db: PrismaClient & { onModuleDestroy(): Promise<void> },
  organizationId = '';
let owner: { id: string; email: string };
const participants: Record<string, { id: string; email: string; name: string }> = {};
const outsiders: Record<string, { id: string; email: string }> = {};
const events: Record<
  string,
  { id: string; slug: string; title: string; sessions: Array<{ id: string; title: string }> }
> = {};
const headers = { Origin: 'http://127.0.0.1:3032', 'X-Ventro-CSRF': '1' };
async function login(page: Page, locale: string, email: string, next: string) {
  await page.goto('/' + locale + '/login?next=' + encodeURIComponent(next));
  await page
    .getByRole('textbox', {
      name: locale === 'ar' ? 'البريد الإلكتروني' : 'Email address',
      exact: true,
    })
    .fill(email);
  await page.getByLabel(locale === 'ar' ? /^كلمة المرور/ : /^Password\b/).fill(password);
  await page
    .getByRole('button', { name: locale === 'ar' ? 'تسجيل الدخول' : 'Sign in', exact: true })
    .click();
  await expect(page).toHaveURL(new RegExp(next.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '$'));
}
async function post(request: APIRequestContext, path: string, body: object = {}) {
  return request.post('/api/' + path, { headers, data: body });
}
async function audit(page: Page) {
  await page.evaluate(axe.source);
  const result = await page.evaluate(async () => {
    const checker = (window as typeof window & { axe: typeof axe }).axe;
    return checker.run(document.querySelector('main')!, { runOnly: ['wcag2a', 'wcag2aa'] });
  });
  expect(result.violations).toEqual([]);
}
test.beforeAll(async () => {
  const url = new URL(process.env.DATABASE_URL!);
  if (
    !['localhost', '127.0.0.1'].includes(url.hostname) ||
    !/^\/ventro_phase2_it_[a-f0-9]{32}$/.test(url.pathname)
  )
    throw Error('Owned local browser database required');
  db = new PrismaService(new ConfigService(validateEnvironment(process.env)));
  const { hash, argon2id } = api('argon2');
  const passwordHash = await hash(password, { type: argon2id });
  owner = await db.user.create({
    data: {
      email: run + '-owner@example.test',
      name: 'Certificate browser organizer',
      passwordHash,
      emailVerifiedAt: new Date(),
    },
  });
  organizationId = (
    await db.organization.create({
      data: {
        approvalStatus: 'APPROVED', // Previously reviewed isolated fixture; normal API creations remain unapproved.

        name: 'Certificate browser workspace',
        slug: run,
        members: { create: { userId: owner.id, role: 'OWNER' } },
      },
    })
  ).id;
  for (const locale of ['en', 'ar']) {
    participants[locale] = await db.user.create({
      data: {
        email: run + '-' + locale + '@example.test',
        name: locale === 'ar' ? 'أحمد عمّان' : 'Certificate browser participant',
        locale,
        passwordHash,
        emailVerifiedAt: new Date(),
      },
    });
    outsiders[locale] = await db.user.create({
      data: {
        email: run + '-' + locale + '-x@example.test',
        name: 'Other certificate account',
        passwordHash,
        emailVerifiedAt: new Date(),
      },
    });
    events[locale] = await db.event.create({
      data: {
        approvalStatus: 'APPROVED', // Previously reviewed isolated fixture; normal API creations remain unapproved.

        organizationId,
        title: locale === 'ar' ? 'ورشة شهادات الفعاليات' : 'Certificate workshop',
        slug: run + '-' + locale,
        status: 'PUBLISHED',
        visibility: 'PUBLIC',
        startsAt: new Date(Date.now() + 86400000),
        endsAt: new Date(Date.now() + 90000000),
        registrationForm: { create: { status: 'PUBLISHED' } },
        sessions: {
          create: {
            title: locale === 'ar' ? 'جلسة التطبيق' : 'Practical session',
            startsAt: new Date(Date.now() + 86400000),
            endsAt: new Date(Date.now() + 87000000),
          },
        },
      },
      include: { sessions: true },
    });
  }
});
test.afterAll(async () => {
  if (organizationId) await db.organization.delete({ where: { id: organizationId } });
  for (const person of [owner, ...Object.values(participants), ...Object.values(outsiders)].filter(
    Boolean,
  ))
    await db.user.delete({ where: { id: person.id } });
  await db?.onModuleDestroy();
});
for (const locale of ['en', 'ar'] as const)
  test(
    'existing certificate tools complete issuance, download, public verification, privacy and revocation: ' +
      locale,
    async ({ page, browser }) => {
      test.setTimeout(240000);
      const t = (en: string, ar: string) => (locale === 'ar' ? ar : en);
      if (locale === 'ar') await page.setViewportSize({ width: 390, height: 844 });
      await page.addInitScript(
        (theme) => localStorage.setItem('theme', theme),
        locale === 'ar' ? 'dark' : 'light',
      );
      const row = events[locale]!,
        person = participants[locale]!;
      const dashboard =
        '/' + locale + '/organizations/' + organizationId + '/dashboard/certificates';
      await login(page, locale, owner.email, dashboard);
      const participantContext = await browser.newContext({
          baseURL: 'http://127.0.0.1:3032',
          viewport: { width: locale === 'ar' ? 390 : 1280, height: 900 },
        }),
        strangerContext = await browser.newContext({ baseURL: 'http://127.0.0.1:3032' }),
        anonymous = await browser.newContext({ baseURL: 'http://127.0.0.1:3032' });
      try {
        const participant = await participantContext.newPage(),
          stranger = await strangerContext.newPage(),
          publicPage = await anonymous.newPage();
        await participant.addInitScript(
          (theme) => localStorage.setItem('theme', theme),
          locale === 'ar' ? 'dark' : 'light',
        );
        await login(participant, locale, person.email, '/' + locale + '/account');
        const registration = await post(
          participant.request,
          'registrations/events/' + row.slug + '/registrations',
          { registrationType: 'ACCOUNT', answers: {} },
        );
        expect(registration.status()).toBe(201);
        const registrationId = (await registration.json()).id as string;
        const ticket = await db.ticket.findUniqueOrThrow({ where: { registrationId } });
        for (const sessionId of [undefined, row.sessions[0]!.id])
          expect(
            (
              await post(
                page.request,
                'organizations/' + organizationId + '/events/' + row.id + '/check-in/scan',
                { credential: ticket.credential, ...(sessionId ? { sessionId } : {}) },
              )
            ).status(),
          ).toBe(200);
        await db.event.update({
          where: { id: row.id },
          data: {
            startsAt: new Date(Date.now() - 7200000),
            endsAt: new Date(Date.now() - 3600000),
          },
        });
        await db.eventSession.updateMany({
          where: { eventId: row.id },
          data: {
            startsAt: new Date(Date.now() - 7200000),
            endsAt: new Date(Date.now() - 3600000),
          },
        });
        await participant.goto('/' + locale + '/certificates');
        await expect(
          participant.getByRole('heading', { name: person.name, exact: true }),
        ).toBeVisible();
        const history = participant
          .getByRole('heading', { name: t('Certificate history', 'سجل الشهادات'), exact: true })
          .locator('..');
        await expect(
          history.getByText(t('No certificates yet.', 'لا توجد شهادات بعد.'), { exact: true }),
        ).toBeVisible();
        // An unsaved privacy choice must survive asynchronous certificate refresh.
        const profile = participant.getByRole('checkbox', {
          name: locale === 'ar' ? 'إظهار الملف' : /profile Visible/i,
        });
        await profile.check();
        await page
          .getByRole('combobox', { name: t('Certificate event', 'فعالية الشهادات'), exact: true })
          .selectOption(row.id);
        await page
          .getByRole('textbox', { name: t('Template name', 'اسم القالب'), exact: true })
          .fill(t('Workshop achievement', 'إنجاز الورشة'));
        await page
          .getByRole('textbox', { name: t('Certificate text', 'نص الشهادة'), exact: true })
          .fill(
            t('Verified completion of the practical workshop.', 'إكمال موثق لورشة التطبيق العملي.'),
          );
        await page
          .getByRole('spinbutton', { name: t('Learning hours', 'ساعات التعلم'), exact: true })
          .fill('4');
        await page.getByRole('checkbox', { name: row.sessions[0]!.title, exact: true }).check();
        await page
          .getByRole('button', {
            name: t('Save certificate rules', 'حفظ قواعد الشهادة'),
            exact: true,
          })
          .click();
        await expect(
          page
            .getByRole('status')
            .filter({ hasText: t('Certificate rules saved.', 'تم حفظ قواعد الشهادة.') }),
        ).toBeVisible();
        const templateId = (
          await db.certificateTemplate.findFirstOrThrow({ where: { eventId: row.id } })
        ).id;
        await page
          .getByRole('button', {
            name: t('Issue eligible certificates', 'إصدار شهادات المؤهلين'),
            exact: true,
          })
          .click();
        await expect(
          page
            .getByRole('status')
            .filter({ hasText: t('Certificates queued: 1', 'شهادات في قائمة الإصدار: 1') }),
        ).toBeVisible();
        await participant
          .getByRole('button', { name: t('Refresh certificates', 'تحديث الشهادات'), exact: true })
          .click();
        await expect(
          history.getByRole('link', { name: t('Download PDF', 'تنزيل PDF'), exact: true }),
        ).toBeVisible({ timeout: 25000 });
        await expect(profile).toBeChecked();
        const certificate = await db.certificate.findUniqueOrThrow({
          where: { registrationId_templateId: { registrationId, templateId } },
        });
        const [download] = await Promise.all([
          participant.waitForEvent('download'),
          history.getByRole('link', { name: t('Download PDF', 'تنزيل PDF'), exact: true }).click(),
        ]);
        expect(download.suggestedFilename()).toBe(
          'ventro-certificate-' + certificate.verificationId + '.pdf',
        );
        expect((await readFile((await download.path())!)).subarray(0, 5).toString()).toBe('%PDF-');
        await publicPage.goto('/' + locale + '/certificates/verify/' + certificate.verificationId);
        await expect(
          publicPage.getByRole('heading', {
            name: t('Valid certificate', 'شهادة صالحة'),
            exact: true,
          }),
        ).toBeVisible();
        await login(stranger, locale, outsiders[locale]!.email, '/' + locale + '/account');
        expect(
          (
            await stranger.request.get(
              '/api/certificates/certificates/' + certificate.id + '/download',
            )
          ).status(),
        ).toBe(404);
        expect(
          (
            await anonymous.request.get(
              '/api/certificates/certificates/' + certificate.id + '/download',
            )
          ).status(),
        ).toBe(401);
        const passport = await db.eventPassport.findUniqueOrThrow({ where: { userId: person.id } });
        expect(
          (await anonymous.request.get('/' + locale + '/passports/' + passport.slug)).status(),
        ).toBe(404);
        for (const label of locale === 'ar'
          ? ['إظهار الفعاليات', 'إظهار الشهادات', 'إظهار الحضور', 'إظهار ساعات التعلم']
          : [
              /events Visible/i,
              /certificates Visible/i,
              /attendance Visible/i,
              /learning Hours Visible/i,
            ])
          await participant.getByRole('checkbox', { name: label }).check();
        const saved = participant.waitForResponse(
          (r) => r.request().method() === 'PATCH' && r.url().endsWith('/certificates/me/passport'),
        );
        await participant
          .getByRole('button', { name: t('Save visibility', 'حفظ الخصوصية'), exact: true })
          .click();
        expect((await saved).status()).toBe(200);
        await publicPage.goto('/' + locale + '/passports/' + passport.slug);
        await expect(
          publicPage.getByRole('heading', { name: person.name, exact: true }),
        ).toBeVisible();
        await expect(
          publicPage
            .getByRole('main')
            .getByText(t('4 verified learning hours', '4 ساعات تعلم موثقة'), {
              exact: true,
            }),
        ).toBeVisible();
        await expect(
          publicPage.getByRole('link', { name: t('Download PDF', 'تنزيل PDF'), exact: true }),
        ).toHaveCount(0);
        expect(await participant.locator('html').getAttribute('dir')).toBe(
          locale === 'ar' ? 'rtl' : 'ltr',
        );
        if (locale === 'ar') await expect(participant.locator('html')).toHaveClass(/dark/);
        for (const current of [page, participant])
          expect(
            await current.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
          ).toBe(true);
        await audit(page);
        await audit(participant);
        await page.screenshot({
          path: resolve('../../.local/phase7/ui-' + locale + '-organizer.png'),
          fullPage: true,
        });
        await participant.screenshot({
          path: resolve('../../.local/phase7/ui-' + locale + '-participant.png'),
          fullPage: true,
        });
        await page
          .getByRole('button', { name: t('Revoke certificate', 'إلغاء الشهادة'), exact: true })
          .click();
        const dialog = page.getByRole('dialog');
        await dialog
          .getByRole('textbox', { name: t('Revocation reason', 'سبب الإلغاء'), exact: true })
          .fill(t('Issued in error', 'صدر بالخطأ'));
        await dialog
          .getByRole('button', { name: t('Confirm revocation', 'تأكيد الإلغاء'), exact: true })
          .click();
        await expect(dialog).not.toBeVisible();
        await publicPage.goto('/' + locale + '/certificates/verify/' + certificate.verificationId);
        await expect(
          publicPage.getByRole('heading', {
            name: t('Certificate is not valid', 'الشهادة غير صالحة'),
            exact: true,
          }),
        ).toBeVisible();
        expect(
          (
            await participant.request.get(
              '/api/certificates/certificates/' + certificate.id + '/download',
            )
          ).status(),
        ).toBe(404);
        await participant
          .getByRole('button', { name: t('Refresh certificates', 'تحديث الشهادات'), exact: true })
          .click();
        await expect(history.getByText(t('Revoked', 'ملغاة'), { exact: false })).toBeVisible();
        await expect(
          participant.getByText(t('No verified certificates yet.', 'لا توجد شهادات موثقة بعد.'), {
            exact: true,
          }),
        ).toBeVisible();
        await profile.uncheck();
        const hidden = participant.waitForResponse(
          (r) => r.request().method() === 'PATCH' && r.url().endsWith('/certificates/me/passport'),
        );
        await participant
          .getByRole('button', { name: t('Save visibility', 'حفظ الخصوصية'), exact: true })
          .click();
        expect((await hidden).status()).toBe(200);
        expect(
          (await publicPage.goto('/' + locale + '/passports/' + passport.slug))!.status(),
        ).toBe(404);
      } finally {
        await participantContext.close();
        await strangerContext.close();
        await anonymous.close();
      }
    },
  );

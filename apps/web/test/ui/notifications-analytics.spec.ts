import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { mkdir, readFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { expect, test, type Page, type APIRequestContext } from '@playwright/test';
import axe from 'axe-core';
import type { PrismaClient } from '../../../api/src/generated/prisma/client';

test.skip(
  !process.env.DATABASE_URL?.includes('/ventro_phase2_it_'),
  'Requires the owned local browser harness',
);
test.use({ actionTimeout: 20000 });
const api = createRequire(resolve('../api/package.json'));
const { PrismaService } = api('./dist/database/prisma.service.js'),
  { ConfigService } = api('@nestjs/config'),
  { validateEnvironment } = api('./dist/config/environment.js');
const run = 'phase8-ui-' + randomUUID(),
  password = 'Phase eight browser fixture passphrase';
let db: PrismaClient & { onModuleDestroy(): Promise<void> }, owner: { id: string; email: string };
const fixtures: Record<
  string,
  {
    organizationId: string;
    eventId: string;
    slug: string;
    person: { id: string; name: string; email: string };
  }
> = {};
const headers = { Origin: 'http://127.0.0.1:3032', 'X-Ventro-CSRF': '1' };
async function post(context: APIRequestContext, path: string, data: object = {}) {
  return context.post('/api/' + path, { headers, data });
}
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
  await expect(page).toHaveURL(next);
}
async function audit(page: Page, selector = 'main') {
  await page.evaluate(axe.source);
  const result = await page.evaluate(
    async (selector) =>
      (window as typeof window & { axe: typeof axe }).axe.run(document.querySelector(selector)!, {
        runOnly: ['wcag2a', 'wcag2aa'],
      }),
    selector,
  );
  expect(result.violations).toEqual([]);
}
test.beforeAll(async () => {
  const url = new URL(process.env.DATABASE_URL!);
  if (
    !['localhost', '127.0.0.1'].includes(url.hostname) ||
    !/^\/ventro_phase2_it_[a-f0-9]{32}$/.test(url.pathname)
  )
    throw Error('Owned local fixture database required');
  db = new PrismaService(new ConfigService(validateEnvironment(process.env)));
  const { hash, argon2id } = api('argon2'),
    passwordHash = await hash(password, { type: argon2id });
  owner = await db.user.create({
    data: {
      email: run + '-owner@example.test',
      name: 'Phase 8 browser organizer',
      passwordHash,
      emailVerifiedAt: new Date(),
    },
  });
  for (const locale of ['en', 'ar']) {
    const person = await db.user.create({
      data: {
        email: run + '-' + locale + '@example.test',
        name: locale === 'ar' ? 'مشارك اختبار الإشعارات' : 'Notification browser participant',
        locale,
        passwordHash,
        emailVerifiedAt: new Date(),
      },
    });
    const org = await db.organization.create({
      data: {
        approvalStatus: 'APPROVED', // Previously reviewed isolated fixture; normal API creations remain unapproved.

        name: 'Phase 8 browser ' + locale,
        slug: run + '-' + locale,
        locale,
        members: { create: { userId: owner.id, role: 'OWNER' } },
      },
    });
    const category = await db.eventCategory.create({
      data: { organizationId: org.id, name: 'Workshop' },
    });
    const event = await db.event.create({
      data: {
        approvalStatus: 'APPROVED', // Previously reviewed isolated fixture; normal API creations remain unapproved.

        organizationId: org.id,
        title: locale === 'ar' ? 'ورشة تحليلات الفعاليات' : 'Event analytics workshop',
        description: 'Complete persisted browser test event',
        categoryId: category.id,
        slug: run + '-' + locale,
        status: 'PUBLISHED',
        visibility: 'PUBLIC',
        capacity: 10,
        venue: 'Amman',
        startsAt: new Date(Date.now() + 72 * 3600000),
        endsAt: new Date(Date.now() + 73 * 3600000),
        registrationForm: { create: { status: 'PUBLISHED' } },
      },
    });
    fixtures[locale] = { organizationId: org.id, eventId: event.id, slug: event.slug, person };
  }
  await mkdir(resolve('../../.local/phase8/screenshots'), { recursive: true });
});
test.afterAll(async () => {
  for (const fixture of Object.values(fixtures))
    await db.organization.delete({ where: { id: fixture.organizationId } });
  for (const actor of [owner, ...Object.values(fixtures).map((row) => row.person)].filter(Boolean))
    await db.user.delete({ where: { id: actor.id } });
  await db?.onModuleDestroy();
});

for (const locale of ['en', 'ar'] as const)
  test(
    'notifications, preferences, provider history, accurate analytics and attendee export: ' +
      locale,
    async ({ page, browser }) => {
      test.setTimeout(240000);
      const t = (en: string, ar: string) => (locale === 'ar' ? ar : en);
      const fixture = fixtures[locale]!,
        { organizationId, eventId, person } = fixture;
      const dashboard = '/' + locale + '/organizations/' + organizationId + '/dashboard';
      const numeric = new Intl.NumberFormat(locale === 'ar' ? 'ar-EG' : 'en-US');
      if (locale === 'ar') await page.setViewportSize({ width: 390, height: 844 });
      await page.addInitScript(
        (theme) => localStorage.setItem('theme', theme),
        locale === 'ar' ? 'dark' : 'light',
      );
      await login(page, locale, owner.email, dashboard + '/analytics');
      const metric = (label: string) =>
        page
          .locator('.dash-metric-card')
          .filter({ has: page.getByText(label, { exact: true }) })
          .locator('.dash-metric-value');
      await expect(metric(t('Confirmed registrations', 'التسجيلات المؤكدة'))).toHaveText(
        numeric.format(0),
      );
      const participantContext = await browser.newContext({
        baseURL: 'http://127.0.0.1:3032',
        viewport: { width: locale === 'ar' ? 390 : 1280, height: 900 },
      });
      try {
        const participant = await participantContext.newPage();
        await participant.addInitScript(
          (theme) => localStorage.setItem('theme', theme),
          locale === 'ar' ? 'dark' : 'light',
        );
        await login(participant, locale, person.email, '/' + locale + '/account');
        const openInbox = async () =>
          participant
            .getByRole('button', { name: new RegExp('^' + t('Notifications', 'الإشعارات')) })
            .click();
        await openInbox();
        const dialog = participant.getByRole('dialog');
        await dialog
          .getByRole('button', { name: t('Email preferences', 'تفضيلات البريد'), exact: true })
          .click();
        for (const name of [
          t('Registration emails', 'رسائل التسجيل'),
          t('Event reminders, updates and cancellations', 'تذكيرات الفعاليات وتحديثاتها وإلغاؤها'),
          t('Certificate emails', 'رسائل الشهادات'),
        ])
          await dialog.getByRole('checkbox', { name, exact: true }).uncheck();
        await dialog
          .getByRole('button', {
            name: t('Save email preferences', 'حفظ تفضيلات البريد'),
            exact: true,
          })
          .click();
        await expect(dialog.getByRole('status')).toHaveText(
          t('Email preferences saved.', 'تم حفظ تفضيلات البريد.'),
        );
        await dialog
          .getByRole('button', { name: t('Close notifications', 'إغلاق الإشعارات'), exact: true })
          .click();
        const booking = await post(
          participant.request,
          'registrations/events/' + fixture.slug + '/registrations',
          { registrationType: 'ACCOUNT', answers: {} },
        );
        expect(booking.status()).toBe(201);
        const registrationId = (await booking.json()).id as string;
        const ticket = await db.ticket.findUniqueOrThrow({ where: { registrationId } });
        expect(
          (
            await post(
              page.request,
              'organizations/' + organizationId + '/events/' + eventId + '/check-in/scan',
              { credential: ticket.credential },
            )
          ).status(),
        ).toBe(200);
        const refresh = async () =>
          page
            .getByRole('button', { name: t('Refresh analytics', 'تحديث التحليلات'), exact: true })
            .click();
        await refresh();
        await expect(metric(t('Confirmed registrations', 'التسجيلات المؤكدة'))).toHaveText(
          numeric.format(1),
        );
        await expect(metric(t('Verified attendance', 'الحضور الموثّق'))).toHaveText(
          numeric.format(1),
        );
        const percent = new Intl.NumberFormat(locale === 'ar' ? 'ar-EG' : 'en-US', {
          style: 'percent',
          maximumFractionDigits: 2,
        });
        await expect(metric(t('Attendance percentage', 'نسبة الحضور'))).toHaveText(
          percent.format(1),
        );
        await expect(metric(t('Current capacity utilization', 'إشغال السعة الحالي'))).toHaveText(
          percent.format(0.1),
        );
        const pollResponse = await post(page.request, 'engagement/events/' + eventId + '/polls', {
          question: 'Browser poll fixture',
          options: ['A', 'B'],
          multiple: false,
        });
        expect(pollResponse.status()).toBe(201);
        const poll = (await pollResponse.json()) as { id: string; options: Array<{ id: string }> };
        expect((await post(page.request, 'engagement/polls/' + poll.id + '/launch')).status()).toBe(
          200,
        );
        expect(
          (
            await post(participant.request, 'engagement/polls/' + poll.id + '/vote', {
              optionIds: [poll.options[0]!.id],
            })
          ).status(),
        ).toBe(200);
        await refresh();
        await expect(metric(t('Poll participants', 'المشاركون في الاستطلاعات'))).toHaveText(
          numeric.format(1),
        );
        await db.event.update({
          where: { id: eventId },
          data: {
            startsAt: new Date(Date.now() - 7200000),
            endsAt: new Date(Date.now() - 3600000),
          },
        });
        const templateResponse = await post(
          page.request,
          'certificates/organizations/' +
            organizationId +
            '/events/' +
            eventId +
            '/certificate-templates',
          { name: 'Browser certificate', learningHours: 2, requiresEventCheckIn: true },
        );
        expect(templateResponse.status()).toBe(201);
        const template = (await templateResponse.json()) as { id: string };
        expect(
          (
            await post(
              page.request,
              'certificates/organizations/' +
                organizationId +
                '/events/' +
                eventId +
                '/certificate-templates/' +
                template.id +
                '/issue',
            )
          ).status(),
        ).toBe(200);
        await expect
          .poll(() => db.certificate.count({ where: { registrationId, status: 'GENERATED' } }), {
            timeout: 30000,
          })
          .toBe(1);
        await refresh();
        await expect(metric(t('Valid certificates issued', 'الشهادات الصالحة الصادرة'))).toHaveText(
          numeric.format(1),
        );
        await page
          .getByRole('combobox', { name: t('Analytics period', 'فترة التحليلات'), exact: true })
          .click();
        await page
          .getByRole('option', { name: t('Last 7 days', 'آخر ٧ أيام'), exact: true })
          .click();
        await expect(
          page.getByRole('img', {
            name: new RegExp(t('Confirmed registrations by day', 'التسجيلات المؤكدة حسب اليوم')),
          }),
        ).toBeVisible();
        const eventTitle = (await db.event.findUniqueOrThrow({ where: { id: eventId } })).title;
        await page
          .getByRole('combobox', { name: t('Analytics event', 'فعالية التحليلات'), exact: true })
          .click();
        await page.getByRole('option', { name: eventTitle, exact: true }).click();
        await expect(metric(t('Confirmed registrations', 'التسجيلات المؤكدة'))).toHaveText(
          numeric.format(1),
        );
        await audit(page);
        expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
          true,
        );
        await page.screenshot({
          path: resolve('../../.local/phase8/screenshots/analytics-' + locale + '.png'),
          fullPage: true,
        });
        await openInbox();
        await expect(
          dialog.getByRole('heading', {
            name: t('Registration confirmed', 'تأكيد التسجيل'),
            exact: true,
          }),
        ).toBeVisible();
        await expect(
          dialog.getByRole('heading', {
            name: t('Certificate issued', 'إصدار الشهادة'),
            exact: true,
          }),
        ).toBeVisible();
        const registrationCard = dialog
          .getByRole('heading', { name: t('Registration confirmed', 'تأكيد التسجيل'), exact: true })
          .locator('..');
        await registrationCard
          .getByRole('button', { name: t('Mark as read', 'تحديد كمقروء'), exact: true })
          .click();
        await expect(
          registrationCard.getByRole('button', {
            name: t('Mark as unread', 'تحديد كغير مقروء'),
            exact: true,
          }),
        ).toBeVisible();
        await registrationCard
          .getByRole('button', { name: t('Mark as unread', 'تحديد كغير مقروء'), exact: true })
          .click();
        await expect(
          registrationCard.getByRole('button', {
            name: t('Mark as read', 'تحديد كمقروء'),
            exact: true,
          }),
        ).toBeVisible();
        await dialog
          .getByRole('button', { name: t('Mark all as read', 'تحديد الكل كمقروء'), exact: true })
          .click();
        await expect
          .poll(() => db.notification.count({ where: { userId: person.id, readAt: null } }))
          .toBe(0);
        await dialog
          .getByRole('combobox', { name: t('Notification filter', 'تصفية الإشعارات'), exact: true })
          .click();
        await participant
          .getByRole('option', { name: t('Unread only', 'غير المقروءة فقط'), exact: true })
          .click();
        await expect(
          dialog.getByText(
            t('No notifications match this filter.', 'لا توجد إشعارات تطابق التصفية.'),
            { exact: true },
          ),
        ).toBeVisible();
        await dialog
          .getByRole('combobox', { name: t('Notification filter', 'تصفية الإشعارات'), exact: true })
          .click();
        await participant
          .getByRole('option', { name: t('All notifications', 'جميع الإشعارات'), exact: true })
          .click();
        await audit(participant, '[role="dialog"]');
        expect(
          await participant.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
        ).toBe(true);
        await participant.screenshot({
          path: resolve('../../.local/phase8/screenshots/inbox-' + locale + '.png'),
          fullPage: true,
        });
        await dialog
          .getByRole('button', { name: t('Email preferences', 'تفضيلات البريد'), exact: true })
          .click();
        await expect(
          dialog.getByRole('checkbox', {
            name: t('Registration emails', 'رسائل التسجيل'),
            exact: true,
          }),
        ).not.toBeChecked();
        await dialog
          .getByRole('checkbox', {
            name: t(
              'Event reminders, updates and cancellations',
              'تذكيرات الفعاليات وتحديثاتها وإلغاؤها',
            ),
            exact: true,
          })
          .check();
        await dialog
          .getByRole('button', {
            name: t('Save email preferences', 'حفظ تفضيلات البريد'),
            exact: true,
          })
          .click();
        await expect(dialog.getByRole('status')).toHaveText(
          t('Email preferences saved.', 'تم حفظ تفضيلات البريد.'),
        );
        await audit(participant, '[role="dialog"]');
        await participant.screenshot({
          path: resolve('../../.local/phase8/screenshots/preferences-' + locale + '.png'),
          fullPage: true,
        });
        await dialog
          .getByRole('button', { name: t('Inbox', 'صندوق الإشعارات'), exact: true })
          .click();
        const updatedTitle = t('Updated browser workshop', 'تحديث ورشة اختبار المتصفح');
        const updated = await page.request.patch(
          '/api/organizations/' + organizationId + '/events/' + eventId,
          { headers, data: { title: updatedTitle } },
        );
        expect(updated.status()).toBe(200);
        // The existing page stays mounted; the open inbox discovers the actual campaign via polling.
        await expect(dialog.getByText(updatedTitle, { exact: true })).toBeVisible({
          timeout: 30000,
        });
        await expect
          .poll(
            () =>
              db.emailOutbox.count({
                where: { registrationId, kind: 'EVENT_UPDATED', status: 'SENT' },
              }),
            { timeout: 25000 },
          )
          .toBe(1);
        await dialog
          .getByRole('button', { name: t('Delivery history', 'سجل التسليم'), exact: true })
          .click();
        await expect(
          dialog.getByText(t('Accepted by email provider', 'قبله مزوّد البريد'), { exact: true }),
        ).toBeVisible();
        await audit(participant, '[role="dialog"]');
        await participant.screenshot({
          path: resolve('../../.local/phase8/screenshots/deliveries-' + locale + '.png'),
          fullPage: true,
        });
        await dialog
          .getByRole('button', { name: t('Close notifications', 'إغلاق الإشعارات'), exact: true })
          .click();
        expect(
          (
            await participant.request.get(
              '/api/organizations/' + organizationId + '/dashboard/analytics',
            )
          ).status(),
        ).toBe(403);
        expect(
          (
            await participant.request.get(
              '/api/registrations/organizations/' +
                organizationId +
                '/events/' +
                eventId +
                '/registrations/export',
            )
          ).status(),
        ).toBe(403);
        await page
          .getByRole('button', { name: t('Organization updates', 'تحديثات المؤسسة'), exact: true })
          .click();
        const notices = page.getByRole('dialog');
        await expect(
          notices.getByRole('link', {
            name: new RegExp(t('Add optional profile details', 'أضف تفاصيل الملف الاختيارية')),
          }),
        ).toBeVisible();
        await expect(
          notices.getByRole('heading', { name: t('Your notifications', 'إشعاراتك'), exact: true }),
        ).toBeVisible();
        await notices
          .getByRole('button', { name: t('Close updates', 'إغلاق التحديثات'), exact: true })
          .click();
        await page.goto(dashboard + '/registrations');
        await page
          .getByRole('combobox', { name: t('Select event', 'اختر الفعالية'), exact: true })
          .selectOption(eventId);
        const [download] = await Promise.all([
          page.waitForEvent('download'),
          page.getByRole('button', { name: t('Export CSV', 'تصدير CSV'), exact: true }).click(),
        ]);
        expect(download.suggestedFilename()).toBe('ventro-registrations.csv');
        expect(await readFile((await download.path())!, 'utf8')).toContain(person.email);
        if (locale === 'ar') {
          await expect(participant.locator('html')).toHaveAttribute('dir', 'rtl');
          await expect(participant.locator('html')).toHaveClass(/dark/);
        }
      } finally {
        await participantContext.close();
      }
    },
  );

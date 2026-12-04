import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { mkdir } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { expect, test, type Page } from '@playwright/test';
import axe from 'axe-core';
import type { PrismaClient } from '../../../api/src/generated/prisma/client';
test.skip(
  !process.env.DATABASE_URL?.includes('/ventro_phase2_it_'),
  'Requires owned browser harness',
);
test.use({ actionTimeout: 20000 });
const api = createRequire(resolve('../api/package.json'));
const { PrismaService } = api('./dist/database/prisma.service.js'),
  { ConfigService } = api('@nestjs/config'),
  { validateEnvironment } = api('./dist/config/environment.js');
const run = 'phase9-ui-' + randomUUID(),
  password = 'Phase nine browser fixture passphrase';
let db: PrismaClient & { onModuleDestroy(): Promise<void> }, passwordHash: string;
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
  await expect(page).toHaveURL(next);
}
async function accessible(page: Page, selector: string) {
  await page.evaluate(axe.source);
  const result = await page.evaluate(
    async (selector) =>
      (window as typeof window & { axe: typeof axe }).axe.run(document.querySelector(selector)!, {
        runOnly: ['wcag2a', 'wcag2aa'],
      }),
    selector,
  );
  expect(result.violations).toEqual([]);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(
    true,
  );
}
test.beforeAll(async () => {
  const url = new URL(process.env.DATABASE_URL!);
  if (
    !['localhost', '127.0.0.1'].includes(url.hostname) ||
    !/^\/ventro_phase2_it_[a-f0-9]{32}$/.test(url.pathname)
  )
    throw Error('Owned local fixture database required');
  db = new PrismaService(new ConfigService(validateEnvironment(process.env)));
  const { hash, argon2id } = api('argon2');
  passwordHash = await hash(password, { type: argon2id });
  await mkdir(resolve('../../.local/phase9/screenshots'), { recursive: true });
});
// The harness drops its owned database; no deletion of application records is required.
test.afterAll(async () => {
  await db?.onModuleDestroy();
});
for (const locale of ['en', 'ar'] as const)
  for (const theme of ['light', 'dark'] as const)
    test(
      'platform, manual subscriptions and private support: ' + locale + ' ' + theme,
      async ({ page, browser }) => {
        test.setTimeout(300000);
        const t = (en: string, ar: string) => (locale === 'ar' ? ar : en),
          key = run + '-' + locale + '-' + theme;
        const operator = await db.user.create({
          data: {
            email: key + '-admin@example.test',
            name: 'Browser platform admin',
            passwordHash,
            emailVerifiedAt: new Date(),
            platformRole: 'PLATFORM_ADMIN',
          },
        });
        const owner = await db.user.create({
          data: {
            email: key + '-owner@example.test',
            name: 'Browser organization owner',
            passwordHash,
            emailVerifiedAt: new Date(),
            locale,
          },
        });
        const member = await db.user.create({
          data: {
            email: key + '-member@example.test',
            name: 'Browser account review',
            passwordHash,
            emailVerifiedAt: new Date(),
          },
        });
        const org = await db.organization.create({
          data: {
            approvalStatus: 'APPROVED', // Previously reviewed isolated fixture; normal API creations remain unapproved.

            name: key,
            slug: key,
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
            categoryId: category.id,
            title: key + ' event',
            slug: key + '-event',
            description: 'Persisted real browser fixture event',
            venue: 'Amman',
            startsAt: new Date(Date.now() + 86400000),
            endsAt: new Date(Date.now() + 90000000),
            status: 'PUBLISHED',
            visibility: 'PUBLIC',
            registrationForm: { create: { status: 'PUBLISHED' } },
          },
        });
        await page.setViewportSize({ width: locale === 'ar' ? 390 : 1440, height: 1000 });
        await page.addInitScript((theme) => localStorage.setItem('theme', theme), theme);
        await login(page, locale, operator.email, '/' + locale + '/platform');
        await expect(
          page.getByRole('heading', {
            name: t('Platform management', 'إدارة المنصة'),
            exact: true,
          }),
        ).toBeVisible();
        const main = page.locator('#workspace-main');
        const search = async (value: string) => {
          const response = page.waitForResponse(
            (result) =>
              result.request().method() === 'GET' &&
              result.url().includes('/api/platform/manage/') &&
              new URL(result.url()).searchParams.get('q') === value,
          );
          await main.getByLabel(t('Search', 'بحث'), { exact: true }).fill(value);
          await main.getByRole('button', { name: t('Search', 'بحث'), exact: true }).click();
          expect((await response).status()).toBe(200);
        };
        await search(member.email);
        const memberRow = main.getByRole('row').filter({ hasText: member.email });
        await expect(memberRow).toBeVisible();
        await memberRow.getByRole('button', { name: t('Review', 'مراجعة'), exact: true }).click();
        let dialog = page.getByRole('dialog');
        await dialog
          .getByRole('textbox', { name: t('Reason', 'السبب'), exact: true })
          .fill('Browser account review completed');
        await dialog
          .getByRole('button', { name: t('Save change', 'حفظ التغيير'), exact: true })
          .click();
        await expect(dialog).not.toBeVisible();
        expect((await db.user.findUniqueOrThrow({ where: { id: member.id } })).status).toBe(
          'DISABLED',
        );
        await main
          .getByRole('button', { name: t('Subscriptions', 'الاشتراكات'), exact: true })
          .click();
        await search(org.name);
        await main
          .getByRole('button', { name: t('Manage access', 'إدارة الوصول'), exact: true })
          .click();
        dialog = page.getByRole('dialog');
        await expect(
          dialog.getByRole('heading', {
            name: t('Subscription and usage', 'الاشتراك والاستخدام'),
            exact: true,
          }),
        ).toBeVisible();
        await dialog
          .getByLabel(t('Manual grant plan', 'خطة المنحة اليدوية'), { exact: true })
          .click();
        await page.getByRole('option', { name: t('Pro', 'الاحترافية'), exact: true }).click();
        await dialog
          .getByLabel(
            t(
              'Expiry date (23:59 UTC, maximum 366 days)',
              'تاريخ الانتهاء (23:59 UTC، بحد أقصى 366 يومًا)',
            ),
            { exact: false },
          )
          .fill(new Date(Date.now() + 7 * 86400000).toISOString().slice(0, 10));
        await dialog
          .getByRole('textbox', { name: t('Reason', 'السبب'), exact: true })
          .fill('Manual browser access grant; no charge');
        await accessible(page, '[role="dialog"]');
        await page.screenshot({
          path: resolve('../../.local/phase9/screenshots/grant-' + locale + '-' + theme + '.png'),
          fullPage: true,
        });
        await dialog
          .getByRole('button', { name: t('Save change', 'حفظ التغيير'), exact: true })
          .click();
        await expect(dialog).not.toBeVisible();
        expect(
          (
            await db.organizationSubscription.findUniqueOrThrow({
              where: { organizationId: org.id },
            })
          ).plan,
        ).toBe('PRO');
        const context = await browser.newContext({
          baseURL: 'http://127.0.0.1:3032',
          viewport: { width: locale === 'ar' ? 390 : 1280, height: 1000 },
        });
        try {
          const account = await context.newPage();
          await account.addInitScript((theme) => localStorage.setItem('theme', theme), theme);
          await login(account, locale, owner.email, '/' + locale + '/account');
          expect((await account.request.get('/api/platform/statistics')).status()).toBe(403);
          await account
            .getByRole('button', { name: t('Support and reports', 'الدعم والبلاغات'), exact: true })
            .click();
          const support = account.getByRole('dialog');
          await support
            .getByRole('textbox', { name: t('Subject', 'الموضوع'), exact: true })
            .fill('Browser support request');
          await support
            .getByRole('textbox', { name: t('Message', 'الرسالة'), exact: true })
            .fill('Please review this actual browser support request.');
          await support
            .getByRole('button', { name: t('Send support request', 'إرسال طلب دعم'), exact: true })
            .click();
          await expect(
            support.getByRole('heading', { name: 'Browser support request', exact: true }),
          ).toBeVisible();
          await support
            .getByRole('textbox', {
              name: t('VENTRO event link', 'رابط فعالية VENTRO'),
              exact: true,
            })
            .fill('http://127.0.0.1:3032/' + locale + '/events/' + event.slug);
          await support
            .getByRole('textbox', { name: t('Report reason', 'سبب البلاغ'), exact: true })
            .fill('Review event content from a real browser request');
          await support
            .getByRole('button', { name: t('Submit report', 'إرسال البلاغ'), exact: true })
            .click();
          await expect
            .poll(() => db.contentReport.count({ where: { userId: owner.id, eventId: event.id } }))
            .toBe(1);
          await accessible(account, '[role="dialog"]');
          await main
            .getByRole('button', { name: t('Support requests', 'طلبات الدعم'), exact: true })
            .click();
          await search('Browser support request');
          // Other theme fixtures may share the subject; use the persisted ID for an exact row.
          const request = await db.supportRequest.findFirstOrThrow({ where: { userId: owner.id } });
          const ownRow = main.getByRole('row').filter({ hasText: request.id });
          await expect(ownRow).toBeVisible();
          await ownRow.getByRole('button', { name: t('Review', 'مراجعة'), exact: true }).click();
          dialog = page.getByRole('dialog');
          await dialog.getByLabel(t('Status', 'الحالة'), { exact: true }).click();
          await page.getByRole('option', { name: t('Resolved', 'تم الحل'), exact: true }).click();
          await dialog
            .getByRole('textbox', { name: t('Review response', 'رد المراجعة'), exact: true })
            .fill('Your support request was reviewed by the platform.');
          await dialog
            .getByRole('button', { name: t('Save change', 'حفظ التغيير'), exact: true })
            .click();
          await expect(dialog).not.toBeVisible();
          await account
            .getByRole('button', { name: t('Close dialog', 'إغلاق النافذة'), exact: true })
            .click();
          await account
            .getByRole('button', { name: t('Support and reports', 'الدعم والبلاغات'), exact: true })
            .click();
          await expect(
            account.getByText(
              t('Support response: ', 'رد الدعم: ') +
                'Your support request was reviewed by the platform.',
              { exact: true },
            ),
          ).toBeVisible();
          await account
            .getByRole('button', { name: t('Close dialog', 'إغلاق النافذة'), exact: true })
            .click();
          await account.goto('/' + locale + '/organizations/' + org.id + '/settings');
          await expect(
            account.getByRole('heading', {
              name: t('Subscription and usage', 'الاشتراك والاستخدام'),
              exact: true,
            }),
          ).toBeVisible();
          await expect(
            account.getByText('Manual browser access grant; no charge', { exact: true }),
          ).toBeVisible();
          await accessible(account, '#workspace-main');
          await account.screenshot({
            path: resolve(
              '../../.local/phase9/screenshots/billing-' + locale + '-' + theme + '.png',
            ),
            fullPage: true,
          });
          await account
            .getByRole('textbox', { name: t('Cancellation reason', 'سبب الإلغاء'), exact: true })
            .fill('Owner ends this manual grant at its recorded expiry.');
          await account
            .getByRole('button', {
              name: t('End grant at expiry', 'إنهاء المنحة عند انتهاء مدتها'),
              exact: true,
            })
            .click();
          await expect
            .poll(
              async () =>
                (
                  await db.organizationSubscription.findUniqueOrThrow({
                    where: { organizationId: org.id },
                  })
                ).state,
            )
            .toBe('CANCELLED');
          await expect(
            account.getByRole('button', {
              name: t('End grant at expiry', 'إنهاء المنحة عند انتهاء مدتها'),
              exact: true,
            }),
          ).not.toBeVisible();
          expect(
            (
              await account.request
                .get('/api/organizations/' + org.id + '/billing')
                .then((response) => response.json())
            ).plan,
          ).toBe('PRO');
        } finally {
          await context.close();
        }
        await main
          .getByRole('button', { name: t('Event moderation', 'مراجعة الفعاليات'), exact: true })
          .click();
        await search(event.title);
        await main.getByRole('button', { name: t('Review', 'مراجعة'), exact: true }).click();
        dialog = page.getByRole('dialog');
        await dialog
          .getByRole('textbox', { name: t('Reason', 'السبب'), exact: true })
          .fill('Browser moderation review for this event');
        await dialog
          .getByRole('button', { name: t('Save change', 'حفظ التغيير'), exact: true })
          .click();
        await expect(dialog).not.toBeVisible();
        expect((await db.event.findUniqueOrThrow({ where: { id: event.id } })).status).toBe(
          'UNPUBLISHED',
        );
        await main
          .getByRole('button', { name: t('Reported content', 'البلاغات'), exact: true })
          .click();
        await search('Review event content');
        await expect(main.getByText(event.title, { exact: true })).toBeVisible();
        const report = await db.contentReport.findUniqueOrThrow({
          where: { userId_eventId: { userId: owner.id, eventId: event.id } },
        });
        await main
          .getByRole('row')
          .filter({ hasText: report.id })
          .getByRole('button', { name: t('Review', 'مراجعة'), exact: true })
          .click();
        dialog = page.getByRole('dialog');
        await dialog.getByLabel(t('Status', 'الحالة'), { exact: true }).click();
        await page.getByRole('option', { name: t('Resolved', 'تم الحل'), exact: true }).click();
        await dialog
          .getByRole('textbox', { name: t('Review response', 'رد المراجعة'), exact: true })
          .fill('Content reviewed; moderation decision recorded.');
        await dialog
          .getByRole('button', { name: t('Save change', 'حفظ التغيير'), exact: true })
          .click();
        await expect(dialog).not.toBeVisible();
        expect((await db.contentReport.findUniqueOrThrow({ where: { id: report.id } })).state).toBe(
          'RESOLVED',
        );
        await main
          .getByRole('button', { name: t('Organizations', 'المؤسسات'), exact: true })
          .click();
        await search(org.name);
        for (const archived of [true, false]) {
          await main.getByRole('button', { name: t('Review', 'مراجعة'), exact: true }).click();
          dialog = page.getByRole('dialog');
          await dialog
            .getByRole('textbox', { name: t('Reason', 'السبب'), exact: true })
            .fill(
              archived
                ? 'Browser temporary organization review'
                : 'Browser organization review completed',
            );
          await dialog
            .getByRole('button', { name: t('Save change', 'حفظ التغيير'), exact: true })
            .click();
          await expect(dialog).not.toBeVisible();
          expect(
            Boolean(
              (await db.organization.findUniqueOrThrow({ where: { id: org.id } })).archivedAt,
            ),
          ).toBe(archived);
          const directoryCard = main
            .locator('.workspace-org-grid')
            .last()
            .getByRole('heading', { name: org.name, exact: true });
          if (archived) await expect(directoryCard).toHaveCount(0);
          else await expect(directoryCard).toBeVisible();
        }
        await main
          .getByRole('button', { name: t('Audit log', 'سجل التدقيق'), exact: true })
          .click();
        await search('PLATFORM_EVENT_MODERATED');
        await expect(
          main.getByText('PLATFORM_EVENT_MODERATED', { exact: true }).first(),
        ).toBeVisible();
        await accessible(page, '#workspace-main');
        await page.screenshot({
          path: resolve(
            '../../.local/phase9/screenshots/platform-' + locale + '-' + theme + '.png',
          ),
          fullPage: true,
        });
        expect((await page.request.get('/api/platform/statistics')).status()).toBe(200);
        expect(
          (
            await page.request.patch('/api/platform/subscriptions/' + org.id, {
              headers,
              data: {
                plan: 'BUSINESS',
                revision: 0,
                state: 'ACTIVE',
                reason: 'Stale browser update denied',
                endsAt: new Date(Date.now() + 86400000).toISOString(),
              },
            })
          ).status(),
        ).toBe(409);
      },
    );

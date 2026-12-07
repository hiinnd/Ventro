import { createRequire } from 'node:module';
import { randomUUID } from 'node:crypto';
import { resolve } from 'node:path';
import { test, expect, type Page } from '@playwright/test';
import type { PrismaClient } from '../../../api/src/generated/prisma/client';
test.skip(
  !process.env.DATABASE_URL?.includes('/ventro_phase2_it_'),
  'Requires the isolated browser harness',
);
const compiled = createRequire(resolve('../api/package.json'));
const { PrismaService } = compiled('./dist/database/prisma.service.js');
const { ConfigService } = compiled('@nestjs/config');
const { validateEnvironment } = compiled('./dist/config/environment.js');
const run = 'approval-ui-' + randomUUID();
const password = 'Ventro!2026';
let db: PrismaClient & { onModuleDestroy(): Promise<void> };
const actors: Record<string, { owner: string; admin: string }> = {};
const orgs: string[] = [],
  users: string[] = [];
const headers = () => ({ Origin: process.env.AUTH_APP_URL!, 'X-Ventro-CSRF': '1' });
test.beforeAll(async () => {
  const url = new URL(process.env.DATABASE_URL!);
  if (
    !['127.0.0.1', 'localhost'].includes(url.hostname) ||
    !/^\/ventro_phase2_it_[a-f0-9]{32}$/.test(url.pathname)
  )
    throw Error('Owned local browser database required');
  db = new PrismaService(new ConfigService(validateEnvironment(process.env)));
  const { hash } = compiled('argon2');
  const passwordHash = await hash(password);
  for (const locale of ['en', 'ar']) {
    const emails = {
      owner: run + '-' + locale + '-owner@example.test',
      admin: run + '-' + locale + '-admin@example.test',
    };
    actors[locale] = emails;
    for (const role of ['owner', 'admin'] as const) {
      const user = await db.user.create({
        data: {
          email: emails[role],
          name: 'Review browser ' + role,
          locale,
          passwordHash,
          emailVerifiedAt: new Date(),
          platformRole: role === 'admin' ? 'PLATFORM_ADMIN' : 'USER',
        },
      });
      users.push(user.id);
    }
  }
});
test.afterAll(async () => {
  await db.organizationVerificationDocument.deleteMany({ where: { organizationId: { in: orgs } } });
  for (const id of orgs) await db.organization.delete({ where: { id } });
  for (const id of users) await db.user.delete({ where: { id } });
  await db?.onModuleDestroy();
});
async function login(page: Page, locale: string, email: string) {
  const response = await page.request.post('/api/auth/login', {
    headers: headers(),
    data: { email, password },
  });
  expect(response.status()).toBe(200);
  await page.goto('/' + locale + '/account');
}
for (const locale of ['en', 'ar'])
  test(
    'organization approval and immediate event publication using existing pages: ' + locale,
    async ({ page, browser }) => {
      test.setTimeout(180000);
      const t = (en: string, ar: string) => (locale === 'ar' ? ar : en);
      await page.setViewportSize({ width: locale === 'ar' ? 390 : 1440, height: 900 });
      await page.addInitScript(
        (value) => localStorage.setItem('theme', value),
        locale === 'ar' ? 'dark' : 'light',
      );
      await login(page, locale, actors[locale]!.owner);
      const name = 'Review organization ' + locale + ' ' + run;
      const created = await page.request.post('/api/organizations', {
        headers: headers(),
        data: {
          name,
          slug: run + '-' + locale,
          description: 'Public organization details for a manual platform review',
          website: 'https://example.test',
          contactEmail: 'support@example.test',
          timezone: 'Asia/Amman',
          locale,
        },
      });
      expect(created.status()).toBe(201);
      const organization = (await created.json()) as { id: string; approvalStatus: string };
      orgs.push(organization.id);
      expect(organization.approvalStatus).toBe('NOT_SUBMITTED');
      await page.goto('/' + locale + '/organizations/' + organization.id + '/settings');
      await page
        .getByLabel(t('Legal / institutional name', 'الاسم القانوني / المؤسسي'), { exact: true })
        .fill(name);
      await page
        .getByLabel(t('Country code (e.g. JO)', 'رمز البلد (مثل JO)'), { exact: true })
        .fill('JO');
      await page
        .getByLabel(t('Institution registration number', 'رقم تسجيل المؤسسة'), { exact: true })
        .fill('FIXTURE-001');
      await page
        .getByRole('button', {
          name: t('Save verification details', 'حفظ بيانات التوثيق'),
          exact: true,
        })
        .click();
      await expect
        .poll(
          async () =>
            (await db.organization.findUniqueOrThrow({ where: { id: organization.id } })).legalName,
        )
        .toBe(name);
      const sharp = compiled('sharp');
      const proof = await sharp({
        create: { width: 80, height: 50, channels: 4, background: '#9b8cff' },
      })
        .png()
        .toBuffer();
      await page
        .getByLabel(t('Choose verification evidence', 'اختر إثبات المؤسسة'), { exact: true })
        .setInputFiles({ name: 'institution-proof.png', mimeType: 'image/png', buffer: proof });
      await page
        .getByRole('button', {
          name: t('Upload private evidence', 'رفع الإثبات الخاص'),
          exact: true,
        })
        .click();
      await expect(
        page.getByRole('link', {
          name: t('Download private evidence', 'تنزيل الإثبات الخاص'),
          exact: true,
        }),
      ).toBeVisible();
      const evidenceLink = await page.getByRole('link', { name: t('Download private evidence', 'تنزيل الإثبات الخاص'), exact: true }).getAttribute('href');
      const evidenceResponse = await page.request.get(evidenceLink!);
      expect(evidenceResponse.status()).toBe(200);
      expect(evidenceResponse.headers()['cache-control']).toBe('private, no-store');
      expect(evidenceResponse.headers()['content-disposition']).toContain('attachment');
      await expect(page.locator('html')).toHaveAttribute('dir', locale === 'ar' ? 'rtl' : 'ltr');
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)).toBe(true);
      await page
        .getByRole('button', { name: t('Request approval', 'طلب الموافقة'), exact: true })
        .click();
      await expect(
        page
          .getByText(t('Awaiting administrator review', 'بانتظار مراجعة الإدارة'), {
            exact: true,
          })
          .first(),
      ).toBeVisible();
      const adminContext = await browser.newContext({
        baseURL: process.env.AUTH_APP_URL,
        viewport: { width: locale === 'ar' ? 390 : 1440, height: 900 },
      });
      await adminContext.addInitScript(value => localStorage.setItem('theme', value), locale === 'ar' ? 'dark' : 'light');
      try {
        const admin = await adminContext.newPage();
        await login(admin, locale, actors[locale]!.admin);
        async function review(resource: 'organizations' | 'events', title: string, decision = t('Approve / reinstate organization', 'الموافقة على المؤسسة / إعادة تفعيلها')) {
          await admin.goto('/' + locale + '/platform');
          await admin
            .getByRole('button', {
              name:
                resource === 'organizations'
                  ? t('Organizations', 'المؤسسات')
                  : t('Event moderation', 'مراجعة الفعاليات'),
              exact: true,
            })
            .click();
          const row = admin
            .getByRole('row')
            .filter({ hasText: title })
            .filter({
              has: admin.getByRole('button', { name: t('Review', 'مراجعة'), exact: true }),
            });
          await row.getByRole('button', { name: t('Review', 'مراجعة'), exact: true }).click();
          const dialog = admin.getByRole('dialog');
          await dialog
            .getByRole('combobox', { name: t('Review decision', 'قرار المراجعة') })
            .click();
          await admin
            .getByRole('option', {
              name: decision,
              exact: true,
            })
            .click();
          await dialog
            .getByLabel(t('Review reason', 'سبب القرار'), { exact: true })
            .fill('Public reference and submitted details checked');
          await dialog
            .getByRole('checkbox', {
              name: t(
                'I reviewed the institutional details and evidence and documented this decision.',
                'راجعت البيانات والإثباتات المؤسسية ووثّقت سبب القرار.',
              ),
            })
            .check();
          await dialog
            .getByRole('button', {
              name: t('Confirm review decision', 'تأكيد قرار المراجعة'),
              exact: true,
            })
            .click();
          await expect(dialog).toBeHidden();
        }
        await review('organizations', name, t('Request additional information', 'طلب معلومات إضافية'));
        await page.reload();
        await expect(page.getByText(t('Additional information required', 'مطلوب معلومات إضافية'), { exact: true }).first()).toBeVisible();
        await expect(page.getByText('Public reference and submitted details checked', { exact: true }).first()).toBeVisible();
        await page.getByRole('button', { name: t('Request approval', 'طلب الموافقة'), exact: true }).click();
        await expect(page.getByText(t('Awaiting administrator review', 'بانتظار مراجعة الإدارة'), { exact: true }).first()).toBeVisible();
        await review('organizations', name);
        await page.reload();
        await expect(
          page.getByText(t('Approved', 'تمت الموافقة'), { exact: true }).first(),
        ).toBeVisible();
        const publicPage = await adminContext.newPage();
        await publicPage.goto('/' + locale + '/organizers/' + run + '-' + locale);
        await expect(
          publicPage.getByText(t('Verified organization', 'مؤسسة موثّقة'), { exact: true }),
        ).toBeVisible();
        await publicPage.close();
        const draftResponse = await page.request.post(
          '/api/organizations/' + organization.id + '/events',
          { headers: headers(), data: {} },
        );
        expect(draftResponse.status()).toBe(201);
        const draft = (await draftResponse.json()) as { id: string; slug: string };
        const title = 'Reviewed course ' + locale + ' ' + run;
        const saved = await page.request.patch(
          '/api/organizations/' + organization.id + '/events/' + draft.id,
          {
            headers: headers(),
            data: {
              title,
              description: 'A public course submitted for review',
              category: 'Training',
              venue: 'Amman',
              visibility: 'PUBLIC',
              startsAt: new Date(Date.now() + 86400000).toISOString(),
              endsAt: new Date(Date.now() + 90000000).toISOString(),
            },
          },
        );
        expect(saved.status()).toBe(200);
        await page.goto('/' + locale + '/organizations/' + organization.id + '/dashboard/events');
        await page
          .locator('article.dash-event-card')
          .filter({ hasText: title })
          .getByRole('button', { name: t('Open builder', 'فتح المنشئ'), exact: true })
          .click();
        page.once('dialog', (dialog) => dialog.accept());
        await page
          .getByRole('button', { name: t('Publish Event', 'نشر الفعالية'), exact: true })
          .click();
        await expect(page.getByRole('dialog').getByRole('status')).toContainText(
          t('Event published.', 'تم نشر الفعالية.'),
        );
        expect((await page.request.get('/api/events/' + draft.slug)).status()).toBe(200);
        const notifications = await db.notification.findMany({
          where: { organizationId: organization.id },
        });
        expect(
          notifications.filter(
            (notice) => notice.eventId === draft.id && notice.kind === 'EVENT_UPDATED',
          ),
        ).toHaveLength(1);
        await admin.goto('/' + locale + '/platform');
        await admin.getByRole('button', { name: t('Notifications', 'الإشعارات') }).click();
        await admin
          .getByRole('article')
          .filter({ hasText: title })
          .getByRole('link', { name: t('Open notification', 'فتح الإشعار') })
          .click();
        await expect(admin).toHaveURL(new RegExp('/' + locale + '/platform\\?eventId=' + draft.id));
        await expect(admin.getByRole('dialog')).toContainText(title);
        await expect(admin.getByRole('dialog')).toContainText(t('Registrations', 'التسجيلات'));
        await admin.getByRole('dialog').getByRole('button', { name: t('Close dialog', 'إغلاق النافذة') }).click();
        const recipient = await db.user.findUniqueOrThrow({
          where: { email: actors[locale]!.admin },
        });
        expect(
          notifications.filter(
            (notice) => notice.kind === 'APPROVAL_REQUESTED' && notice.userId === recipient.id,
          ),
        ).toHaveLength(2);
        expect(notifications.filter((notice) => notice.kind === 'APPROVAL_DECIDED')).toHaveLength(
          4,
        );
        await review('organizations', name, t('Suspend organization', 'تعليق المؤسسة'));
        await page.goto('/' + locale + '/organizations/' + organization.id + '/settings');
        await expect(page.getByText(t('Suspended', 'معلّقة'), { exact: true }).first()).toBeVisible();
        await expect(page.getByRole('button', { name: t('Request approval', 'طلب الموافقة'), exact: true })).toHaveCount(0);
        expect((await page.request.post('/api/organizations/' + organization.id + '/events', { headers: headers(), data: {} })).status()).toBe(403);
        expect((await page.request.get('/' + locale + '/organizers/' + run + '-' + locale)).status()).toBe(404);
      } finally {
        await adminContext.close();
      }
    },
  );

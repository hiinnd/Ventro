import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { randomUUID } from 'node:crypto';
import { test, expect } from '@playwright/test';

test.skip(
  !process.env.DATABASE_URL?.includes('/ventro_phase2_it_'),
  'Requires the isolated browser database',
);
const api = createRequire(resolve('../api/package.json'));
const { PrismaService } = api('./dist/database/prisma.service.js');
const { ConfigService } = api('@nestjs/config');
const { validateEnvironment } = api('./dist/config/environment.js');
const run = 'auth-rbac-' + randomUUID();
const password = 'Phase three browser passphrase 2026';
let db: InstanceType<typeof PrismaService>;
let user: { id: string; email: string };
let owned: string;
let staff: string;
let participant: string;

test.beforeAll(async () => {
  const url = new URL(process.env.DATABASE_URL!);
  if (
    !['localhost', '127.0.0.1'].includes(url.hostname) ||
    !/^\/ventro_phase2_it_[a-f0-9]{32}$/.test(url.pathname)
  )
    throw Error('Dedicated local test database required');
  db = new PrismaService(new ConfigService(validateEnvironment(process.env)));
  const { hash, argon2id } = api('argon2');
  user = await db.user.create({
    data: {
      email: run + '@example.test',
      name: 'Workspace switching actor',
      passwordHash: await hash(password, { type: argon2id }),
      emailVerifiedAt: new Date(),
    },
  });
  for (const role of ['OWNER', 'CHECK_IN_STAFF', 'PARTICIPANT'] as const) {
    const org = await db.organization.create({
      data: {
        approvalStatus: 'APPROVED', // Previously reviewed isolated fixture; normal API creations remain unapproved.

        name: role + ' workspace',
        slug: run + '-' + role.toLowerCase().replaceAll('_', '-'),
        members: { create: { userId: user.id, role } },
      },
    });
    if (role === 'OWNER') owned = org.id;
    if (role === 'CHECK_IN_STAFF') staff = org.id;
    if (role === 'PARTICIPANT') participant = org.id;
  }
});
test.afterAll(async () => {
  for (const id of [owned, staff, participant].filter(Boolean))
    await db.organization.delete({ where: { id } });
  if (user) await db.user.delete({ where: { id: user.id } });
  await db?.onModuleDestroy();
});
for (const locale of ['en', 'ar'] as const) {
  test(
    'workspace switching preserves role restrictions and rejects expired sessions: ' + locale,
    async ({ page }) => {
      if (locale === 'ar') await page.setViewportSize({ width: 390, height: 844 });
      await page.addInitScript(
        (theme) => localStorage.setItem('theme', theme),
        locale === 'ar' ? 'dark' : 'light',
      );
      await page.goto('/' + locale + '/login');
      await page
        .getByRole('textbox', {
          name: locale === 'en' ? 'Email address' : 'البريد الإلكتروني',
          exact: true,
        })
        .fill(user.email);
      await page.getByLabel(locale === 'en' ? /^Password\b/ : /^كلمة المرور/).fill(password);
      await page
        .getByRole('button', { name: locale === 'en' ? 'Sign in' : 'تسجيل الدخول', exact: true })
        .click();
      await expect(page).not.toHaveURL(/\/login(?:\?|$)/);
      await page.goto('/' + locale + '/organizations/' + owned + '/dashboard');
      await page
        .getByTitle(locale === 'en' ? 'Switch organization' : 'تبديل المؤسسة', { exact: true })
        .click();
      const dialog = page.getByRole('dialog');
      await expect(dialog.getByRole('button', { name: /CHECK_IN_STAFF workspace/ })).toBeVisible();
      await expect(dialog.getByRole('button', { name: /PARTICIPANT workspace/ })).toHaveCount(0);
      await dialog.getByRole('button', { name: /CHECK_IN_STAFF workspace/ }).click();
      await expect(page).toHaveURL(
        '/' + locale + '/organizations/' + staff + '/dashboard/attendees',
      );
      await expect(
        page.getByRole('heading', {
          name: locale === 'en' ? 'Secure entry desk' : 'نقطة دخول آمنة',
          exact: true,
        }),
      ).toBeVisible();
      expect(
        (
          await page.request.get('/api/organizations/' + staff + '/events/check-in-options')
        ).status(),
      ).toBe(200);
      expect(
        (await page.request.get('/api/organizations/' + staff + '/dashboard/overview')).status(),
      ).toBe(403);
      // A selected organization never confers the rights of the user's other memberships.
      expect(
        (
          await page.request.get('/api/organizations/' + participant + '/events/check-in-options')
        ).status(),
      ).toBe(403);
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
        true,
      );
      await db.session.updateMany({
        where: { userId: user.id },
        data: { expiresAt: new Date(Date.now() - 1000) },
      });
      expect((await page.request.get('/api/auth/session')).status()).toBe(401);
      await page.reload();
      await expect(page).toHaveURL(new RegExp('/' + locale + '/login\\?'));
    },
  );
}

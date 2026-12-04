import { expect, test } from '@playwright/test';
for (const locale of ['en', 'ar'] as const)
  for (const theme of ['light', 'dark'] as const)
    for (const view of ['login', 'register'] as const)
      test(
        'password visibility and home navigation: ' + [locale, theme, view].join('/'),
        async ({ page }) => {
          const t = (en: string, ar: string) => (locale === 'ar' ? ar : en);
          await page.setViewportSize({ width: theme === 'dark' ? 390 : 1440, height: 900 });
          await page.addInitScript((value) => localStorage.setItem('theme', value), theme);
          let submissions = 0;
          page.on('request', (request) => {
            if (request.method() === 'POST' && /\/api\/auth\//.test(request.url())) submissions++;
          });
          await page.goto('/' + locale + '/' + view);
          const password = page.locator('input[name="password"]');
          await password.fill('Ventro!2026');
          await expect(password).toHaveAttribute('type', 'password');
          await page
            .getByRole('button', { name: t('Show password', 'إظهار كلمة المرور'), exact: true })
            .click();
          await expect(password).toHaveAttribute('type', 'text');
          await expect(password).toHaveValue('Ventro!2026');
          await page
            .getByRole('button', { name: t('Hide password', 'إخفاء كلمة المرور'), exact: true })
            .press('Enter');
          await expect(password).toHaveAttribute('type', 'password');
          if (view === 'register') {
            const confirm = page.locator('input[name="confirm"]');
            await confirm.fill('Ventro!2026');
            await page
              .getByRole('button', {
                name: t('Show password confirmation', 'إظهار تأكيد كلمة المرور'),
                exact: true,
              })
              .click();
            await expect(confirm).toHaveAttribute('type', 'text');
            await expect(password).toHaveAttribute('type', 'password');
            await page
              .getByRole('button', {
                name: t('Hide password confirmation', 'إخفاء تأكيد كلمة المرور'),
                exact: true,
              })
              .click();
            await expect(confirm).toHaveAttribute('type', 'password');
            await page.locator('input[name="name"]').fill('Password policy check');
            await page.locator('input[name="email"]').fill('policy@example.test');
            for (const invalid of [
              'Abcd1!2',
              'Abcdefghi1!23',
              'abcdefgh1',
              'abcdefgh!',
              '1234567!',
              'Abcd 1!2',
            ]) {
              await password.fill(invalid);
              await confirm.fill(invalid);
              await page
                .getByRole('button', { name: t('Create account', 'إنشاء حساب'), exact: true })
                .click();
              await expect(password).toHaveAttribute('aria-invalid', 'true');
              await expect(password).toBeFocused();
            }
          }
          expect(submissions).toBe(0);
          expect(
            await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
          ).toBe(true);
          const home = page.getByRole('link', {
            name: t('Back to home', 'العودة للرئيسية'),
            exact: true,
          });
          await expect(home).toHaveAttribute('href', '/' + locale);
          await home.click();
          await expect(page).toHaveURL('/' + locale);
        },
      );

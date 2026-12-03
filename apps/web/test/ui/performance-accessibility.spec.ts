import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { expect, test } from '@playwright/test';

for (const locale of ['en', 'ar'] as const)
  for (const device of ['mobile', 'desktop'] as const)
    for (const theme of ['light', 'dark'] as const)
      test(`font delivery, hydration and layout stability: ${locale}/${device}/${theme}`, async ({
        page,
      }) => {
        await page.setViewportSize({ width: device === 'mobile' ? 390 : 1440, height: 900 });
        await page.emulateMedia({ colorScheme: theme, reducedMotion: 'no-preference' });
        const errors: string[] = [];
        const apiCalls: string[] = [];
        page.on('pageerror', (error) => errors.push(error.message));
        page.on('console', (message) => {
          if (
            message.type() === 'error' &&
            /hydrat|Minified React error #(418|423|425)/i.test(message.text())
          )
            errors.push(message.text());
        });
        page.on('request', (request) => {
          const path = new URL(request.url()).pathname;
          if (path.startsWith('/api/')) apiCalls.push(request.method() + ' ' + path);
        });
        await page.addInitScript(() => {
          const target = window as typeof window & { __ventroCls: number };
          target.__ventroCls = 0;
          new PerformanceObserver((list) => {
            for (const entry of list.getEntries()) {
              const shift = entry as PerformanceEntry & { value: number; hadRecentInput: boolean };
              if (!shift.hadRecentInput) target.__ventroCls += shift.value;
            }
          }).observe({ type: 'layout-shift', buffered: true });
        });
        await page.goto('/' + locale);
        await expect(page.locator('.c-hero-stage')).toHaveAttribute('data-interactive', 'true');
        await expect(page.locator('.c-hero-actions')).toHaveCSS('opacity', '1');
        await page.evaluate(() => document.fonts.ready);
        await expect(page.locator('html')).toHaveAttribute('dir', locale === 'ar' ? 'rtl' : 'ltr');
        await expect(page.locator('html')).toHaveClass(theme === 'dark' ? /dark/ : /light/);
        const preloads = await page.locator('link[rel="preload"][as="font"]').evaluateAll((links) =>
          links.map((link) => ({
            href: link.getAttribute('href')!,
            cors: link.getAttribute('crossorigin'),
          })),
        );
        expect(preloads).toHaveLength(locale === 'ar' ? 4 : 2);
        for (const { href, cors } of preloads) {
          expect(cors).toBe('anonymous');
          const match = href.match(/^\/fonts\/(.+)\.([a-f0-9]{12})\.woff2$/);
          expect(match).not.toBeNull();
          const response = await page.request.get(href);
          expect(response.status()).toBe(200);
          expect(response.headers()['cache-control']).toContain('immutable');
          const bytes = await response.body();
          expect(createHash('sha256').update(bytes).digest('hex').slice(0, 12)).toBe(match![2]);
          const family = match![1]!.startsWith('inter-')
            ? '@fontsource-variable/inter'
            : match![1]!.startsWith('plus-jakarta-')
              ? '@fontsource-variable/plus-jakarta-sans'
              : '@fontsource/ibm-plex-sans-arabic';
          expect(
            bytes.equals(
              await readFile(resolve('node_modules', family, 'files', match![1] + '.woff2')),
            ),
          ).toBe(true);
        }
        const fontRequests = await page.evaluate(() =>
          performance
            .getEntriesByType('resource')
            .map((entry) => new URL(entry.name).pathname)
            .filter((path) => /\.woff2?$/.test(path)),
        );
        expect(fontRequests.filter((path) => path.startsWith('/fonts/')).length).toBe(
          preloads.length,
        );
        if (locale === 'ar')
          expect(fontRequests.some((path) => path.includes('/_next/static/media/ibm-plex'))).toBe(
            false,
          );
        await page.waitForTimeout(300);
        expect(
          await page.evaluate(
            () => (window as typeof window & { __ventroCls: number }).__ventroCls,
          ),
        ).toBeLessThanOrEqual(0.1);
        expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
          true,
        );
        expect(errors).toEqual([]);
        expect(apiCalls).toEqual([]);
      });

test.describe('mobile touch navigation', () => {
  test.use({ hasTouch: true, isMobile: true, viewport: { width: 390, height: 844 } });
  for (const locale of ['en', 'ar'] as const)
    for (const theme of ['light', 'dark'] as const)
      test(`existing menu opens, closes and navigates by touch: ${locale}/${theme}`, async ({
        page,
      }) => {
        await page.emulateMedia({ colorScheme: theme });
        await page.goto('/' + locale);
        const open = page.getByRole('button', {
          name: locale === 'ar' ? 'فتح التنقّل' : 'Open navigation',
          exact: true,
        });
        await open.tap();
        const dialog = page.getByRole('dialog');
        await expect(dialog).toBeVisible();
        await dialog
          .getByRole('button', {
            name: locale === 'ar' ? 'إغلاق التنقّل' : 'Close navigation',
            exact: true,
          })
          .tap();
        await expect(dialog).not.toBeVisible();
        await open.tap();
        await dialog.locator(`a[href="/${locale}/features"]`).tap();
        await expect(page).toHaveURL(new RegExp('/' + locale + '/features$'));
        await expect(page.locator('h1')).toBeVisible();
        await expect(page.locator('html')).toHaveAttribute('dir', locale === 'ar' ? 'rtl' : 'ltr');
        await expect(page.locator('html')).toHaveClass(theme === 'dark' ? /dark/ : /light/);
      });
});

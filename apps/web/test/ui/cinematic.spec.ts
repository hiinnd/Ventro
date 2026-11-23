import { expect, test } from '@playwright/test';
import axe from 'axe-core';

for (const locale of ['en', 'ar'] as const) {
  for (const theme of ['light', 'dark'] as const) {
    test(`cinematic journey and product controls: ${locale} / ${theme}`, async ({ page }) => {
      test.setTimeout(120000);
      // The reduced-motion mode deliberately exposes every scene through controls without pinning.
      await page.emulateMedia({ reducedMotion: 'reduce' });
      await page.setViewportSize({ width: 390, height: 844 });
      await page.addInitScript((value) => localStorage.setItem('theme', value), theme);
      const errors: string[] = [];
      const writes: string[] = [];
      page.on('pageerror', (error) => errors.push(error.message));
      page.on('request', (request) => {
        if (['POST', 'PATCH', 'PUT', 'DELETE'].includes(request.method()))
          writes.push(request.url());
      });
      await page.goto('/' + locale);
      await expect(page.locator('html')).toHaveAttribute('dir', locale === 'ar' ? 'rtl' : 'ltr');
      await expect(page.locator('.c-hero-actions a').first()).toHaveAttribute(
        'href',
        '/' + locale + '/dashboard',
      );
      await expect(page.locator('.c-hero-actions a').last()).toHaveAttribute(
        'href',
        '/' + locale + '/events',
      );
      await expect(page.locator('.c-floating-ticket')).toHaveCSS('transform', 'none');
      await page.locator('#event-journey').scrollIntoViewIfNeeded();
      const steps = page.locator('.c-story-steps button');
      await expect(steps).toHaveCount(7);
      await page.addScriptTag({ content: axe.source });
      for (let index = 0; index < 7; index++) {
        await steps.nth(index).click();
        await expect(steps.nth(index)).toHaveAttribute('aria-current', 'step');
        await expect(page.locator('#journey-scene')).toHaveAttribute('data-step', String(index));
        const violations = await page.evaluate(async () =>
          (
            await window.axe.run(document.querySelector('#event-journey')!, {
              runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21aa'] },
            })
          ).violations.map((item) => ({
            id: item.id,
            targets: item.nodes.map((node) => node.target),
          })),
        );
        expect(violations).toEqual([]);
      }
      await steps.nth(3).click();
      await page.locator('#journey-scene button').click();
      await expect(page.locator('.c-scanner')).toHaveClass(/is-complete/);
      await page.locator('#journey-scene button').click();
      await expect(page.locator('.c-scanner')).not.toHaveClass(/is-complete/);
      await steps.nth(4).click();
      await page.locator('#journey-scene .c-demo-poll button').first().click();
      await expect(page.locator('#journey-scene .c-demo-poll button').first()).toHaveAttribute(
        'aria-pressed',
        'true',
      );
      await page.locator('.c-deferred-explorer').scrollIntoViewIfNeeded();
      const explorer = page.locator('.c-explorer');
      await expect(explorer.getByRole('tab')).toHaveCount(8);
      await explorer.getByRole('tab').first().focus();
      await page.keyboard.press(locale === 'ar' ? 'ArrowLeft' : 'ArrowRight');
      await expect(explorer.getByRole('tab').nth(1)).toHaveAttribute('aria-selected', 'true');
      await explorer.getByRole('tab').nth(5).click();
      await explorer.locator('.c-demo-poll button').nth(1).click();
      await expect(explorer.locator('.c-demo-poll button').nth(1)).toHaveAttribute(
        'aria-pressed',
        'true',
      );
      await expect(page.locator('.c-gallery-card')).toHaveCount(5);
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
        true,
      );
      expect(writes).toEqual([]);
      expect(errors).toEqual([]);
    });
  }
}

test('desktop native scroll advances the pinned journey and pointer tilt resets', async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto('/en');
  const stage = page.locator('.c-hero-stage');
  await expect(stage).toHaveAttribute('data-interactive', 'true');
  // Theme initialization can briefly hide the page after the island has hydrated.
  await expect(stage).toBeVisible();
  const box = await stage.boundingBox();
  expect(box).not.toBeNull();
  await page.mouse.move(box!.x + box!.width * 0.8, box!.y + 100);
  await expect
    .poll(() => stage.evaluate((element) => element.style.getPropertyValue('--pointer-x')))
    .not.toBe('');
  await page.mouse.move(5, 5);
  await expect
    .poll(() => stage.evaluate((element) => element.style.getPropertyValue('--pointer-x')))
    .toBe('0deg');
  await page.locator('#event-journey').scrollIntoViewIfNeeded();
  await expect(page.locator('.c-story-steps button')).toHaveCount(7);
  await expect(page.locator('.c-story-sticky')).toHaveCSS('position', 'sticky');
  for (const [fraction, step] of [
    [0.05, 0],
    [0.5, 3],
    [0.94, 6],
  ]) {
    await page.evaluate((progress) => {
      const element = document.querySelector('#event-journey')!;
      const bounds = element.getBoundingClientRect();
      scrollTo({
        top: scrollY + bounds.top + (bounds.height - innerHeight) * progress!,
        behavior: 'instant',
      });
    }, fraction);
    await expect(page.locator('#journey-scene')).toHaveAttribute('data-step', String(step));
  }
});

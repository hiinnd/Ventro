import { expect, test } from '@playwright/test';
import axe from 'axe-core';
import { mkdirSync } from 'node:fs';
import { resolve } from 'node:path';

for (const locale of ['en', 'ar'] as const) {
  for (const theme of ['light', 'dark'] as const) {
    test(`motion preferences and responsive depth: ${locale} / ${theme}`, async ({ page }) => {
      test.setTimeout(120000);
      const errors: string[] = [];
      page.on('pageerror', (error) => errors.push(error.message));
      await page.emulateMedia({ reducedMotion: 'no-preference' });
      await page.setViewportSize({ width: 1440, height: 1000 });
      await page.addInitScript((value) => localStorage.setItem('theme', value), theme);
      await page.goto('/' + locale);
      await page.evaluate(() => document.fonts.ready);
      const stage = page.locator('.c-hero-stage');
      await expect(stage).toHaveAttribute('data-pointer-motion', 'true');
      await expect(stage).toBeVisible();
      const floatingTicket = page.locator('.c-floating-ticket');
      await expect(floatingTicket).toHaveCSS('animation-name', 'ventro-ticket-float');
      await expect(floatingTicket).toHaveCSS('animation-iteration-count', 'infinite');
      const bounds = await stage.boundingBox();
      expect(bounds).not.toBeNull();
      await stage.hover({ position: { x: bounds!.width * 0.75, y: bounds!.height * 0.45 } });
      await expect
        .poll(() =>
          stage.evaluate((element) => parseFloat(element.style.getPropertyValue('--pointer-x'))),
        )
        .toBeGreaterThan(0.1);
      const gallery = page.locator('.c-gallery-image').first();
      await gallery.scrollIntoViewIfNeeded();
      await expect(gallery).toHaveAttribute('data-pointer-motion', 'true');
      await expect(gallery).toBeVisible();
      // Hover the exposed photo itself; the caption is a separate layer.
      // Locator.hover waits through deferred hydration and the initial reveal.
      await gallery.hover({ position: { x: 500, y: 80 } });
      await expect
        .poll(() =>
          gallery
            .locator('div')
            .first()
            .evaluate((element) => new DOMMatrixReadOnly(getComputedStyle(element).transform).m41),
        )
        .toBeGreaterThan(0.1);

      // A preference change while hovering must stop motion without requiring navigation.
      await page.emulateMedia({ reducedMotion: 'reduce' });
      await expect(stage).toHaveAttribute('data-pointer-motion', 'false');
      await expect
        .poll(() => stage.evaluate((element) => element.style.getPropertyValue('--pointer-x')))
        .toBe('0deg');
      await expect(floatingTicket).toHaveCSS('animation-name', 'none');
      await expect(gallery).toHaveAttribute('data-pointer-motion', 'false');
      await expect
        .poll(() =>
          gallery
            .locator('div')
            .first()
            .evaluate((element) =>
              Math.abs(new DOMMatrixReadOnly(getComputedStyle(element).transform).m41),
            ),
        )
        .toBeLessThan(0.01);
      await expect(page.locator('.c-floating-chart i').first()).toHaveCSS('animation-name', 'none');

      const directory = resolve('../../.local/design-only/responsive');
      mkdirSync(directory, { recursive: true });
      for (const width of [1440, 768, 390]) {
        await page.setViewportSize({ width, height: 1000 });
        if (width < 1100) {
          await expect(page.locator('.c-floating-certificate')).toBeHidden();
          await expect(page.locator('.c-floating-analytics')).toBeHidden();
        }
        expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
          true,
        );
        const actions = page.locator('.c-hero-actions a');
        await expect(actions.first()).toHaveAttribute('href', '/' + locale + '/dashboard');
        await expect(actions.last()).toHaveAttribute('href', '/' + locale + '/events');
        expect((await actions.first().boundingBox())!.height).toBeGreaterThanOrEqual(44);
        await page
          .locator('.c-hero')
          .screenshot({ path: resolve(directory, `${locale}-${theme}-${width}.png`) });
      }
      expect(errors).toEqual([]);
    });
  }
}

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

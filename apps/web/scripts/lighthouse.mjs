import { mkdir, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { createRequire } from 'node:module';
import lighthouse from 'lighthouse';
import { launch } from 'chrome-launcher';
// Reuse Lighthouse's installed driver rather than adding a browser dependency.
const puppeteer = createRequire(import.meta.resolve('lighthouse'))('puppeteer-core');

const origin = process.env.LIGHTHOUSE_URL ?? 'http://127.0.0.1:3000';
const output = resolve(process.env.LIGHTHOUSE_OUTPUT_DIR ?? '../../.local/lighthouse');
const profiles = process.env.LIGHTHOUSE_PROFILES?.split(',') ?? [
  'en-mobile-light',
  'ar-mobile-light',
  'en-desktop-light',
  'ar-desktop-light',
  'en-mobile-dark',
  'ar-mobile-dark',
  'en-desktop-dark',
  'ar-desktop-dark',
];
if (profiles.some((name) => !/^(en|ar)-(mobile|desktop)-(light|dark)$/.test(name)))
  throw new Error('Invalid Lighthouse profile');
const runs = Number(process.env.LIGHTHOUSE_RUNS ?? '1');
if (!Number.isInteger(runs) || runs < 1 || runs > 5) throw new Error('Use 1–5 complete runs');
await mkdir(output, { recursive: true });
const installedChrome = 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const chrome = await launch({
  chromePath:
    process.env.CHROME_PATH ?? (existsSync(installedChrome) ? installedChrome : undefined),
  chromeFlags: ['--headless', '--disable-gpu', '--no-first-run'],
});
let browser;
try {
  browser = await puppeteer.connect({ browserURL: 'http://127.0.0.1:' + chrome.port });
  // Warm server rendering/image optimization equally; each audit still resets
  // browser storage/cache. Do not compare a cold optimizer with a warm one.
  const warm = await browser.newPage();
  for (const locale of ['en', 'ar'])
    await warm.goto(new URL('/' + locale, origin).href, { waitUntil: 'networkidle0' });
  await warm.close();
  const results = [];
  for (let run = 1; run <= runs; run++)
    for (const name of profiles) {
      const [locale, device, theme] = name.split('-');
      const page = await browser.newPage();
      await page.emulateMediaFeatures([
        { name: 'prefers-color-scheme', value: theme },
        { name: 'prefers-reduced-motion', value: 'no-preference' },
      ]);
      const desktop = device === 'desktop';
      const result = await lighthouse(
        new URL('/' + locale, origin).href,
        {
          port: chrome.port,
          output: ['html', 'json'],
          logLevel: 'error',
          onlyCategories: ['performance', 'accessibility', 'best-practices', 'seo'],
          ...(desktop
            ? {
                formFactor: 'desktop',
                screenEmulation: {
                  mobile: false,
                  width: 1350,
                  height: 940,
                  deviceScaleFactor: 1,
                  disabled: false,
                },
                throttling: {
                  rttMs: 40,
                  throughputKbps: 10240,
                  cpuSlowdownMultiplier: 1,
                  requestLatencyMs: 0,
                  downloadThroughputKbps: 0,
                  uploadThroughputKbps: 0,
                },
              }
            : {}),
        },
        undefined,
        page,
      );
      if (!result || result.lhr.runtimeError)
        throw new Error(JSON.stringify(result?.lhr.runtimeError ?? 'No Lighthouse result'));
      const actual = await page.evaluate(() => ({
        dark: document.documentElement.classList.contains('dark'),
        direction: document.documentElement.dir,
      }));
      if (
        actual.dark !== (theme === 'dark') ||
        actual.direction !== (locale === 'ar' ? 'rtl' : 'ltr')
      )
        throw new Error('Incorrect theme/direction: ' + name);
      const file = name + (runs > 1 ? '-run' + run : '');
      await writeFile(resolve(output, file + '.html'), result.report[0]);
      await writeFile(resolve(output, file + '.json'), result.report[1]);
      const scores = Object.fromEntries(
        Object.entries(result.lhr.categories).map(([key, value]) => [
          key,
          Math.round(value.score * 100),
        ]),
      );
      const finding = {
        name,
        run,
        actual,
        scores,
        metrics: Object.fromEntries(
          [
            'first-contentful-paint',
            'largest-contentful-paint',
            'total-blocking-time',
            'cumulative-layout-shift',
            'speed-index',
          ].map((id) => [id, result.lhr.audits[id].displayValue]),
        ),
        numericMetrics: Object.fromEntries(
          [
            'first-contentful-paint',
            'largest-contentful-paint',
            'total-blocking-time',
            'cumulative-layout-shift',
            'speed-index',
          ].map((id) => [id, result.lhr.audits[id].numericValue]),
        ),
        warnings: result.lhr.runWarnings,
        failedAudits: Object.values(result.lhr.audits)
          .filter((audit) => audit.score !== null && audit.score < 1)
          .map((audit) => ({ id: audit.id, title: audit.title, value: audit.displayValue })),
      };
      results.push(finding);
      await writeFile(resolve(output, 'summary.json'), JSON.stringify(results, null, 2) + '\n');
      console.log(JSON.stringify(finding, null, 2));
      await page.close();
    }
  await writeFile(resolve(output, 'summary.json'), JSON.stringify(results, null, 2) + '\n');
} finally {
  await browser?.disconnect();
  await chrome.kill();
}

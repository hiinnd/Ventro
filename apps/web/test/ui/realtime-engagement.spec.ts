import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { randomUUID } from 'node:crypto';
import { expect, test, type Page, type APIRequestContext } from '@playwright/test';
import type { PrismaClient } from '../../../api/src/generated/prisma/client';

test.skip(
  !process.env.DATABASE_URL?.includes('/ventro_phase2_it_'),
  'Requires the owned realtime browser harness',
);
test.use({ actionTimeout: 20000 });
const api = createRequire(resolve('../api/package.json'));
const { PrismaService } = api('./dist/database/prisma.service.js');
const { ConfigService } = api('@nestjs/config');
const { validateEnvironment } = api('./dist/config/environment.js');
const run = 'realtime-ui-' + randomUUID();
const password = 'Realtime browser passphrase 2026';
const webOrigin = 'http://localhost:3032';
let db: PrismaClient & { onModuleDestroy(): Promise<void> };
let owner: { id: string; email: string };
let organizationId = '';
const participants: Record<string, Array<{ id: string; email: string }>> = {};
const events: Record<string, { id: string; slug: string; title: string }> = {};
const headers = { Origin: webOrigin, 'X-Ventro-CSRF': '1' };
async function login(page: Page, locale: string, email: string, next: string) {
  await page.goto(webOrigin + '/' + locale + '/login?next=' + encodeURIComponent(next));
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
  await expect(page).toHaveURL(webOrigin + next);
}
async function post(request: APIRequestContext, path: string, body: object = {}) {
  return request.post(webOrigin + '/api/' + path, { headers, data: body });
}
test.beforeAll(async () => {
  const url = new URL(process.env.DATABASE_URL!);
  if (
    !['127.0.0.1', 'localhost'].includes(url.hostname) ||
    !/^\/ventro_phase2_it_[a-f0-9]{32}$/.test(url.pathname)
  )
    throw Error('Dedicated browser database required');
  db = new PrismaService(new ConfigService(validateEnvironment(process.env)));
  const { hash, argon2id } = api('argon2');
  const passwordHash = await hash(password, { type: argon2id });
  owner = await db.user.create({
    data: {
      email: run + '-owner@example.test',
      name: 'Realtime browser owner',
      passwordHash,
      emailVerifiedAt: new Date(),
    },
  });
  organizationId = (
    await db.organization.create({
      data: {
        approvalStatus: 'APPROVED', // Previously reviewed isolated fixture; normal API creations remain unapproved.

        name: 'Realtime browser workspace',
        slug: run,
        members: { create: { userId: owner.id, role: 'OWNER' } },
      },
    })
  ).id;
  for (const locale of ['en', 'ar']) {
    participants[locale] = [];
    for (const index of [0, 1])
      participants[locale]!.push(
        await db.user.create({
          data: {
            email: run + '-' + locale + '-' + index + '@example.test',
            name: 'Realtime browser participant',
            locale,
            passwordHash,
            emailVerifiedAt: new Date(),
          },
        }),
      );
    events[locale] = await db.event.create({
      data: {
        approvalStatus: 'APPROVED', // Previously reviewed isolated fixture; normal API creations remain unapproved.

        organizationId,
        title: locale === 'ar' ? 'فعالية التفاعل المباشر' : 'Live engagement event',
        slug: run + '-' + locale,
        status: 'PUBLISHED',
        visibility: 'PUBLIC',
        description: 'Realtime browser verification',
        venue: 'Amman',
        startsAt: new Date(Date.now() + 7 * 86400000),
        endsAt: new Date(Date.now() + 8 * 86400000),
        registrationForm: { create: { status: 'PUBLISHED' } },
      },
    });
  }
});
test.afterAll(async () => {
  if (organizationId) await db.organization.delete({ where: { id: organizationId } });
  for (const person of [owner, ...Object.values(participants).flat()].filter(Boolean))
    await db.user.delete({ where: { id: person.id } });
  await db?.onModuleDestroy();
});
for (const locale of ['en', 'ar'] as const) {
  test(
    'polls, questions, moderation and reconnect synchronize three real browser clients without reload: ' +
      locale,
    async ({ page, browser }) => {
      test.setTimeout(240000);
      const t = (en: string, ar: string) => (locale === 'ar' ? ar : en);
      const event = events[locale]!;
      const dashboard = '/' + locale + '/organizations/' + organizationId + '/dashboard/polls';
      await page.addInitScript(
        (theme) => localStorage.setItem('theme', theme),
        locale === 'ar' ? 'dark' : 'light',
      );
      await login(page, locale, owner.email, dashboard);
      await page
        .getByRole('combobox', { name: t('Select event', 'اختر فعالية'), exact: true })
        .selectOption(event.id);
      const firstContext = await browser.newContext({ baseURL: webOrigin });
      const secondContext = await browser.newContext({
        baseURL: webOrigin,
        viewport: { width: locale === 'ar' ? 390 : 1280, height: 900 },
      });
      const presenter = await page.context().newPage();
      try {
        const a = await firstContext.newPage(),
          b = await secondContext.newPage();
        const websocketUrls: string[] = [];
        b.on('websocket', (socket) => websocketUrls.push(socket.url()));
        for (const [index, participantPage] of [a, b].entries()) {
          await participantPage.addInitScript(
            (theme) => localStorage.setItem('theme', theme),
            locale === 'ar' ? 'dark' : 'light',
          );
          await login(
            participantPage,
            locale,
            participants[locale]![index]!.email,
            '/' + locale + '/account',
          );
          expect(
            (
              await post(
                participantPage.request,
                'registrations/events/' + event.slug + '/registrations',
                { registrationType: 'ACCOUNT', answers: {} },
              )
            ).status(),
          ).toBe(201);
          await participantPage.goto(webOrigin + '/' + locale + '/events/' + event.slug + '/live');
          await expect(
            participantPage.getByRole('heading', { name: event.title, exact: true }),
          ).toBeVisible();
        }
        await presenter.goto(webOrigin + '/' + locale + '/events/' + event.slug + '/presenter');
        const pollQuestion = t('Which session should open?', 'ما الجلسة التي تبدأ أولًا؟');
        const choices =
          locale === 'ar'
            ? ['تصميم المنتج', 'تجارب المجتمع']
            : ['Product vision', 'Community panel'];
        await page.getByPlaceholder(t('Question', 'السؤال'), { exact: true }).fill(pollQuestion);
        await page
          .getByPlaceholder(t('Options separated by commas', 'خيارات مفصولة بفواصل'), {
            exact: true,
          })
          .fill(choices.join(locale === 'ar' ? '،' : ', '));
        await page
          .getByRole('button', { name: t('Save poll', 'حفظ الاستطلاع'), exact: true })
          .click();
        const card = page
          .locator('article')
          .filter({ has: page.getByRole('heading', { name: pollQuestion, exact: true }) });
        await expect(card.getByText('DRAFT', { exact: true })).toBeVisible();
        await expect(
          presenter.getByRole('heading', { name: pollQuestion, exact: true }),
        ).toBeVisible();
        await expect(a.getByText(pollQuestion, { exact: true })).toHaveCount(0);
        await expect(b.getByText(pollQuestion, { exact: true })).toHaveCount(0);
        await card
          .getByRole('button', { name: t('Launch live', 'إطلاق مباشر'), exact: true })
          .click();
        await expect(a.getByRole('heading', { name: pollQuestion, exact: true })).toBeVisible();
        await expect(b.getByRole('heading', { name: pollQuestion, exact: true })).toBeVisible();
        await a.getByRole('radio', { name: new RegExp(choices[0]!) }).check();
        await a.getByRole('button', { name: t('Vote', 'تصويت'), exact: true }).click();
        await expect(
          a.getByRole('button', { name: t('Vote', 'تصويت'), exact: true }),
        ).toBeDisabled();
        await expect(
          b.getByRole('radio', { name: new RegExp(choices[0]!) }).locator('..'),
        ).toContainText('(1)');
        const presenterCard = presenter
          .locator('article')
          .filter({ has: presenter.getByRole('heading', { name: pollQuestion, exact: true }) });
        await expect(presenterCard.getByText('1 · 100%', { exact: true })).toBeVisible();
        await expect(card.locator('li').filter({ hasText: choices[0]! })).toContainText(': 1');
        const stored = await db.poll.findFirstOrThrow({
          where: { eventId: event.id, question: pollQuestion },
          include: { options: true },
        });
        expect(
          (
            await post(a.request, 'engagement/polls/' + stored.id + '/vote', {
              optionIds: [stored.options[0]!.id],
            })
          ).status(),
        ).toBe(409);
        expect(
          (
            await a.request.get(
              webOrigin + '/api/engagement/events/' + event.id + '/state?view=organizer',
            )
          ).status(),
        ).toBe(404);
        expect(
          (
            await a.request.get(webOrigin + '/' + locale + '/events/' + event.slug + '/presenter')
          ).status(),
        ).toBe(404);
        const content = t('Will the slides be shared?', 'هل ستتم مشاركة شرائح العرض؟');
        await a
          .getByRole('textbox', { name: t('Your question', 'سؤالك'), exact: true })
          .fill(content);
        await a
          .getByRole('button', { name: t('Submit question', 'إرسال السؤال'), exact: true })
          .click();
        await expect(b.getByText(content, { exact: true })).toBeVisible();
        const questionRow = page
          .locator('li')
          .filter({ has: page.getByText(content, { exact: true }) });
        await expect(questionRow).toBeVisible();
        const upvote = b.getByRole('button', {
          name: t('Upvote question: ', 'التصويت للسؤال: ') + content,
          exact: true,
        });
        await upvote.click();
        await expect(upvote).toBeDisabled();
        await expect(
          a.locator('li').filter({ has: a.getByText(content, { exact: true }) }),
        ).toContainText(t('1 votes', '1 أصوات'));
        await questionRow
          .getByRole('button', { name: t('Mark answered', 'وضع علامة تمت الإجابة'), exact: true })
          .click();
        await expect(
          b.locator('li').filter({ has: b.getByText(content, { exact: true }) }),
        ).toContainText('✓');
        await questionRow
          .getByRole('button', { name: t('Hide question', 'إخفاء السؤال'), exact: true })
          .click();
        await expect(a.getByText(content, { exact: true })).toHaveCount(0);
        await expect(b.getByText(content, { exact: true })).toHaveCount(0);
        await questionRow
          .getByRole('button', { name: t('Approve', 'اعتماد'), exact: true })
          .click();
        await expect(a.getByText(content, { exact: true })).toBeVisible();
        await expect(upvote).toBeDisabled();
        expect(websocketUrls).toHaveLength(1);
        expect(websocketUrls[0]).toMatch(/^ws:\/\/localhost:3032\/socket\.io\?/);
        await secondContext.setOffline(true);
        const missed = t('A question while disconnected', 'سؤال أثناء انقطاع الاتصال');
        await a
          .getByRole('textbox', { name: t('Your question', 'سؤالك'), exact: true })
          .fill(missed);
        await a
          .getByRole('button', { name: t('Submit question', 'إرسال السؤال'), exact: true })
          .click();
        await expect(a.getByText(missed, { exact: true })).toBeVisible();
        await card
          .getByRole('button', { name: t('Close poll', 'إغلاق الاستطلاع'), exact: true })
          .click();
        await expect(a.getByText(pollQuestion, { exact: true })).toHaveCount(0);
        await expect(presenterCard.getByText('CLOSED', { exact: true })).toBeVisible();
        await secondContext.setOffline(false);
        await expect(b.getByText(missed, { exact: true })).toBeVisible({ timeout: 30000 });
        await expect(b.getByText(pollQuestion, { exact: true })).toHaveCount(0);
        expect(await b.locator('html').getAttribute('dir')).toBe(locale === 'ar' ? 'rtl' : 'ltr');
        expect(await b.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
          true,
        );
        expect((await post(b.request, 'auth/logout')).status()).toBe(204);
        await questionRow
          .getByRole('button', { name: t('Hide question', 'إخفاء السؤال'), exact: true })
          .click();
        await expect(
          b.getByRole('status').filter({ hasText: t('not authorized', 'غير مصرح') }),
        ).toBeVisible();
        await expect(b.getByText(missed, { exact: true })).toHaveCount(0);
        expect(await db.pollVote.count({ where: { pollId: stored.id } })).toBe(1);
      } finally {
        await presenter.close();
        await firstContext.close();
        await secondContext.close();
      }
    },
  );
}

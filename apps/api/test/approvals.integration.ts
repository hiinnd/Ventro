import { createRequire } from 'node:module';
import { randomUUID } from 'node:crypto';
import { execFileSync, fork, type ChildProcess } from 'node:child_process';
import { resolve } from 'node:path';
import { createWriteStream, mkdirSync } from 'node:fs';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Client } from 'pg';
import { config } from 'dotenv';
import { ConfigService } from '@nestjs/config';
import request from 'supertest';
import sharp from 'sharp';
const compiled = createRequire(import.meta.url);
const { PrismaService } = compiled(
  '../dist/database/prisma.service.js',
) as typeof import('../dist/database/prisma.service.js');
const { validateEnvironment } = compiled(
  '../dist/config/environment.js',
) as typeof import('../dist/config/environment.js');
const { decryptPayload } = compiled(
  '../dist/auth/crypto.js',
) as typeof import('../dist/auth/crypto.js');
const run = randomUUID().replaceAll('-', '');
const database = 'ventro_org_it_' + run;
const origin = 'http://127.0.0.1:3000';
const password = 'Ventro!2026';
const selectedEmail = 'selected-' + run + '@example.test';
let db: InstanceType<typeof PrismaService>, operator: Client, child: ChildProcess | undefined;
let baseUrl = '',
  created = false,
  adminCookie = '',
  ownerCookie = '',
  foreignCookie = '',
  organizationId = '',
  eventId = '',
  slug = '';
let secret = '';
mkdirSync(resolve('../../.local/moderation'), { recursive: true });
const apiLog = createWriteStream(resolve('../../.local/moderation/approvals-api.log'), {
  flags: 'a',
});
function call(cookie: string, method: 'get' | 'post' | 'patch', path: string, body?: object) {
  const req = request(baseUrl)
    [method]('/api/v1/' + path)
    .set('Origin', origin)
    .set('X-Ventro-CSRF', '1');
  if (cookie) req.set('Cookie', cookie);
  if (method !== 'get') req.send(body ?? {});
  req.on('response', (result) => {
    if (result.status >= 500)
      console.error('Review API unavailable', {
        method,
        path,
        status: result.status,
        message: result.body?.message,
      });
  });
  return req;
}
async function register(email: string, verify = true) {
  await call('', 'post', 'auth/register', {
    email,
    name: 'Review integration actor',
    password,
    locale: 'en',
  }).expect(202);
  const user = await db.user.findUniqueOrThrow({ where: { email } });
  const row = await db.emailOutbox.findFirstOrThrow({
    where: { userId: user.id, kind: 'VERIFY_EMAIL' },
  });
  // Capture the encrypted normal outbox before the worker redacts its payload.
  let token: string | undefined;
  if (row.encryptedPayload) {
    const payload = decryptPayload(secret, row.encryptedPayload) as { link: string };
    token = payload.link.split('#token=')[1];
  }
  if (!token) {
    for (let attempt = 0; attempt < 80 && !token; attempt++) {
      const messages = (await (
        await fetch(
          'http://127.0.0.1:8025/api/v1/search?query=' + encodeURIComponent('to:' + email),
        )
      ).json()) as { messages: { ID: string }[] };
      for (const message of messages.messages) {
        const detail = (await (
          await fetch('http://127.0.0.1:8025/api/v1/message/' + message.ID)
        ).json()) as { Text: string };
        token = detail.Text.match(/#token=([a-f0-9]{64})/)?.[1];
        if (token) break;
      }
      if (!token) await new Promise((done) => setTimeout(done, 100));
    }
  }
  expect(token).toMatch(/^[a-f0-9]{64}$/);
  if (verify) await call('', 'post', 'auth/verify-email', { token }).expect(200);
  const login = await call('', 'post', 'auth/login', { email, password }).expect(200);
  return {
    user,
    cookie: (login.headers['set-cookie'] as unknown as string[])[0]!.split(';')[0]!,
    token: token!,
  };
}
const orgPath = () => 'organizations/' + organizationId;
const eventPath = () => orgPath() + '/events/' + eventId;
async function decide(
  target: 'organizations' | 'events',
  id: string,
  version: number,
  decision = 'APPROVE',
) {
  return call(adminCookie, 'patch', 'platform/' + target + '/' + id + '/approval', {
    version,
    decision,
    confirmed: true,
    reason: 'Public details and organizer reference reviewed',
  });
}
describe('verified admin provisioning and publication approvals, real isolated PostgreSQL and HTTP', () => {
  beforeAll(async () => {
    config({ path: resolve('../../.env'), quiet: true });
    const url = new URL(process.env.DATABASE_URL!);
    if (process.env.NODE_ENV === 'production' || !['localhost', '127.0.0.1'].includes(url.hostname))
      throw Error('Local test database required');
    operator = new Client({ connectionString: url.href });
    await operator.connect();
    if (!/^ventro_org_it_[a-f0-9]{32}$/.test(database)) throw Error('Invalid fixture ownership');
    await operator.query('CREATE DATABASE "' + database + '"');
    created = true;
    url.pathname = '/' + database;
    Object.assign(process.env, {
      NODE_ENV: 'test',
      DATABASE_URL: url.href,
      AUTH_APP_URL: origin,
      WEB_ORIGINS: origin,
      AUTH_RATE_NAMESPACE: 'review-it-' + run,
      LOG_LEVEL: 'warn',
      SMTP_HOST: '127.0.0.1',
      SMTP_PORT: '1025',
      SMTP_SECURE: 'false',
      SMTP_REQUIRE_TLS: 'false',
      SMTP_USER: '',
      SMTP_PASSWORD: '',
      SMTP_FROM: 'no-reply@ventro.test',
      PLATFORM_ADMIN_BOOTSTRAP_EMAIL: selectedEmail,
      AI_PROVIDER: 'disabled',
    });
    execFileSync(
      process.execPath,
      [compiled.resolve('prisma/build/index.js'), 'migrate', 'deploy'],
      { env: process.env, stdio: 'pipe', timeout: 60000 },
    );
    const settings = validateEnvironment(process.env);
    secret = settings.AUTH_SECRET;
    db = new PrismaService(new ConfigService(settings) as never);
    child = fork(resolve('test/integration-server.mjs'), [], {
      env: process.env,
      execArgv: [],
      silent: true,
    });
    child.stdout?.pipe(apiLog, { end: false });
    child.stderr?.pipe(apiLog, { end: false });
    baseUrl = await new Promise<string>((done, reject) => {
      const timer = setTimeout(() => reject(Error('Owned review API startup timeout')), 60000);
      child!.once('message', (message: { port: number }) => {
        clearTimeout(timer);
        done('http://127.0.0.1:' + message.port);
      });
      child!.once('exit', () => {
        clearTimeout(timer);
        reject(Error('Owned review API exited'));
      });
    });
  }, 120000);
  afterAll(async () => {
    if (child && child.exitCode === null) {
      const exit = new Promise<void>((done) => child!.once('exit', () => done()));
      if (child.connected) child.send('stop');
      const timer = setTimeout(() => child?.kill(), 10000);
      await exit;
      clearTimeout(timer);
    }
    await db?.onModuleDestroy();
    if (created && /^ventro_org_it_[a-f0-9]{32}$/.test(database))
      await operator.query('DROP DATABASE "' + database + '" WITH (FORCE)');
    await operator?.end();
    apiLog.end();
  }, 30000);

  it('grants only the operator-selected mailbox after valid verification, never from registration input', async () => {
    await call('', 'post', 'auth/register', {
      email: selectedEmail,
      name: 'No role injection',
      password,
      platformRole: 'PLATFORM_ADMIN',
    }).expect(400);
    const selected = await register(selectedEmail, false);
    expect(
      (await db.user.findUniqueOrThrow({ where: { id: selected.user.id } })).platformRole,
    ).toBe('USER');
    await call(selected.cookie, 'get', 'platform/statistics').expect(403);
    await call('', 'post', 'auth/verify-email', { token: 'ab'.repeat(32) }).expect(400);
    const credential = await db.emailVerificationToken.findFirstOrThrow({
      where: { userId: selected.user.id, usedAt: null },
    });
    await db.emailVerificationToken.update({
      where: { id: credential.id },
      data: { expiresAt: new Date(Date.now() - 1000) },
    });
    await call('', 'post', 'auth/verify-email', { token: selected.token }).expect(400);
    expect(
      (await db.user.findUniqueOrThrow({ where: { id: selected.user.id } })).platformRole,
    ).toBe('USER');
    await db.emailVerificationToken.update({
      where: { id: credential.id },
      data: { expiresAt: credential.expiresAt },
    });
    await db.user.update({ where: { id: selected.user.id }, data: { status: 'DISABLED' } });
    await call('', 'post', 'auth/verify-email', { token: selected.token }).expect(400);
    expect(
      (await db.user.findUniqueOrThrow({ where: { id: selected.user.id } })).platformRole,
    ).toBe('USER');
    await db.user.update({ where: { id: selected.user.id }, data: { status: 'ACTIVE' } });
    await call('', 'post', 'auth/verify-email', { token: selected.token }).expect(200);
    await call('', 'post', 'auth/verify-email', { token: selected.token }).expect(400);
    expect(
      (await db.user.findUniqueOrThrow({ where: { id: selected.user.id } })).platformRole,
    ).toBe('PLATFORM_ADMIN');
    const verifiedLogin = await call('', 'post', 'auth/login', {
      email: selectedEmail,
      password,
    }).expect(200);
    adminCookie = (verifiedLogin.headers['set-cookie'] as unknown as string[])[0]!.split(';')[0]!;
    await call(adminCookie, 'get', 'platform/statistics').expect(200);
    const normal = await register('owner-' + run + '@example.test');
    ownerCookie = normal.cookie;
    const foreign = await register('foreign-' + run + '@example.test');
    foreignCookie = foreign.cookie;
    expect((await db.user.findUniqueOrThrow({ where: { id: normal.user.id } })).platformRole).toBe(
      'USER',
    );
    await call(ownerCookie, 'get', 'platform/statistics').expect(403);
    expect(
      await db.auditLog.count({
        where: { action: 'PLATFORM_ROLE_CHANGED', actorId: selected.user.id },
      }),
    ).toBe(1);
  });

  it('requires owner submission and admin review before organizer publication; rejects cross-tenant and forged approvals', async () => {
    const org = await call(ownerCookie, 'post', 'organizations', {
      name: 'Verified reference organization',
      slug: 'review-' + run,
      description: 'Organization with public details available for manual review',
      website: 'https://example.test',
      contactEmail: 'support@example.test',
      timezone: 'Asia/Amman',
      locale: 'en',
    }).expect(201);
    organizationId = org.body.id;
    expect(org.body.approvalStatus).toBe('NOT_SUBMITTED');
    await call(foreignCookie, 'post', orgPath() + '/approval').expect(403);
    await call(ownerCookie, 'patch', orgPath(), { approvalStatus: 'APPROVED' }).expect(400);
    const submitted = await call(ownerCookie, 'post', orgPath() + '/approval').expect(200);
    const version = submitted.body.approvalReview.version as number;
    await call(ownerCookie, 'post', orgPath() + '/approval').expect(200);
    await call(ownerCookie, 'patch', 'platform/organizations/' + organizationId + '/approval', {
      decision: 'APPROVE',
      version,
      confirmed: true,
      reason: 'Attempt self approval',
    }).expect(403);
    await decide('organizations', organizationId, version - 1).then((result) =>
      expect(result.status).toBe(409),
    );
    await decide('organizations', organizationId, version).then((result) =>
      expect(result.status).toBe(200),
    );
    expect(
      await db.notification.count({ where: { organizationId, kind: 'APPROVAL_REQUESTED' } }),
    ).toBe(1);
    expect(
      await db.notification.count({ where: { organizationId, kind: 'APPROVAL_DECIDED' } }),
    ).toBe(1);
    const draft = await call(ownerCookie, 'post', orgPath() + '/events').expect(201);
    eventId = draft.body.id;
    slug = draft.body.slug;
    await call(ownerCookie, 'patch', eventPath(), {
      title: 'Reviewed public course',
      description: 'An event requiring platform approval',
      category: 'Training',
      visibility: 'PUBLIC',
      venue: 'Amman',
      startsAt: new Date(Date.now() + 86400000).toISOString(),
      endsAt: new Date(Date.now() + 90000000).toISOString(),
    }).expect(200);
    const png = await sharp({
      create: { width: 32, height: 18, channels: 4, background: '#101b35' },
    })
      .png()
      .toBuffer();
    await request(baseUrl)
      .post('/api/v1/' + eventPath() + '/cover')
      .set('Cookie', ownerCookie)
      .set('Origin', origin)
      .set('X-Ventro-CSRF', '1')
      .attach('file', png, 'review.png')
      .expect(201);
    await call('', 'get', 'platform/events/' + eventId + '/cover').expect(401);
    await call(ownerCookie, 'get', 'platform/events/' + eventId + '/cover').expect(403);
    await call(adminCookie, 'get', 'platform/events/' + eventId + '/cover')
      .expect(200)
      .expect('Content-Type', /image\/png/);
    await call('', 'get', 'events/' + slug + '/cover').expect(404);
    const pending = await call(ownerCookie, 'post', eventPath() + '/publish').expect(200);
    expect(pending.body.status).toBe('DRAFT');
    expect(pending.body.approvalStatus).toBe('PENDING');
    await call('', 'get', 'events/' + slug).expect(404);
    await call('', 'get', 'events/' + slug + '/registration-form').expect(404);
    const reviews = await call(
      adminCookie,
      'get',
      'platform/manage/events?approval=PENDING',
    ).expect(200);
    expect(reviews.body.items.some((row: { id: string }) => row.id === eventId)).toBe(true);
    const results = await Promise.all([
      decide('events', eventId, pending.body.approvalReview.version),
      decide('events', eventId, pending.body.approvalReview.version),
    ]);
    expect(results.map((result) => result.status).sort()).toEqual([200, 409]);
    const published = await call('', 'get', 'events/' + slug).expect(200);
    expect(published.body.status).toBe('PUBLISHED');
    expect(published.body.approvalReview).toBeUndefined();
    expect(published.body.approvalRequestedById).toBeUndefined();
  });

  it('invalidates prior approval on content/form changes and supports rejection, correction and resubmission', async () => {
    const edited = await call(ownerCookie, 'patch', eventPath(), {
      description: 'Changed public claims require a new review',
    }).expect(200);
    expect(edited.body.status).toBe('UNPUBLISHED');
    expect(edited.body.approvalStatus).toBe('NOT_SUBMITTED');
    await call('', 'get', 'events/' + slug).expect(404);
    const pending = await call(ownerCookie, 'post', eventPath() + '/publish').expect(200);
    await decide('events', eventId, pending.body.approvalReview.version, 'REJECT').then((result) =>
      expect(result.status).toBe(200),
    );
    const rejected = await call(ownerCookie, 'get', eventPath()).expect(200);
    expect(rejected.body.approvalStatus).toBe('REJECTED');
    expect(rejected.body.approvalReview.reason).toBeTruthy();
    const again = await call(ownerCookie, 'post', eventPath() + '/publish').expect(200);
    await decide('events', eventId, again.body.approvalReview.version).then((result) =>
      expect(result.status).toBe(200),
    );
    await call(ownerCookie, 'post', eventPath() + '/registration-form', {
      fields: [
        {
          key: 'consent',
          type: 'CONSENT',
          label: 'I agree to the actual event terms',
          required: true,
        },
      ],
    }).expect(201);
    expect((await db.event.findUniqueOrThrow({ where: { id: eventId } })).approvalStatus).toBe(
      'NOT_SUBMITTED',
    );
    await call('', 'get', 'events/' + slug).expect(404);
    const before = await db.organization.findUniqueOrThrow({ where: { id: organizationId } });
    await call(ownerCookie, 'patch', orgPath(), {
      name: before.name,
      description: before.description,
      website: 'https://changed.example.test',
      contactEmail: before.contactEmail,
      locale: 'en',
      timezone: before.timezone,
    }).expect(200);
    expect(
      (await db.organization.findUniqueOrThrow({ where: { id: organizationId } })).approvalStatus,
    ).toBe('NOT_SUBMITTED');
    await call(ownerCookie, 'post', eventPath() + '/publish').expect(409);
  });
  it('delivers branded current review notices through local Mailpit in English and Arabic', async () => {
    const owner = await db.organizationMember.findFirstOrThrow({
      where: { organizationId, role: 'OWNER' },
      select: { userId: true },
    });
    await db.user.update({ where: { id: owner.userId }, data: { locale: 'ar' } });
    const pending = await call(ownerCookie, 'post', orgPath() + '/approval').expect(200);
    const version = pending.body.approvalReview.version as number;
    const admin = await db.user.findUniqueOrThrow({ where: { email: selectedEmail } });
    async function delivered(key: string) {
      for (let attempt = 0; attempt < 120; attempt++) {
        const row = await db.emailOutbox.findUnique({ where: { dedupeKey: key } });
        if (row?.status === 'SENT') {
          expect(row.providerResponseCode).toMatch(/^2\d\d$/);
          expect(row.providerMessageId).toBeTruthy();
          expect(row.encryptedPayload).toBe('');
          return;
        }
        if (row?.status === 'FAILED') throw Error('Local review email failed');
        await new Promise((done) => setTimeout(done, 150));
      }
      throw Error('Local review provider acceptance timeout');
    }
    await delivered(
      ['approval', 'ORGANIZATION', organizationId, version, 'PENDING', admin.id].join(':'),
    );
    await decide('organizations', organizationId, version, 'REJECT').then((result) =>
      expect(result.status).toBe(200),
    );
    await delivered(
      ['approval', 'ORGANIZATION', organizationId, version, 'REJECTED', owner.userId].join(':'),
    );
    const ownerAccount = await db.user.findUniqueOrThrow({ where: { id: owner.userId } });
    for (const [email, direction, path] of [
      [selectedEmail, 'ltr', '/en/platform'],
      [ownerAccount.email, 'rtl', '/ar/organizations/' + organizationId + '/settings'],
    ]) {
      const results = (await (
        await fetch(
          'http://127.0.0.1:8025/api/v1/search?query=' + encodeURIComponent('to:' + email),
        )
      ).json()) as { messages: { ID: string }[] };
      let found = false;
      for (const summary of results.messages) {
        const mail = (await (
          await fetch('http://127.0.0.1:8025/api/v1/message/' + summary.ID)
        ).json()) as { HTML: string; Text: string; From: { Name: string; Address: string } };
        if (!mail.Text.includes(path!)) continue;
        expect(mail.HTML).toContain('dir="' + direction + '"');
        expect(mail.HTML).toContain('cid:ventro-logo');
        expect(mail.From).toMatchObject({ Name: 'VENTRO', Address: 'no-reply@ventro.test' });
        found = true;
        break;
      }
      expect(found).toBe(true);
    }
  });
});

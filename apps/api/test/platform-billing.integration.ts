import { createRequire } from 'node:module';
import { randomUUID } from 'node:crypto';
import { fork, execFileSync, type ChildProcess } from 'node:child_process';
import { resolve } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Client } from 'pg';
import { config } from 'dotenv';
import { ConfigService } from '@nestjs/config';
import { hash, argon2id } from 'argon2';
import request from 'supertest';
import {
  billingOverviewSchema,
  platformListSchemas,
  platformStatisticsSchema,
  supportListSchema,
} from '@ventro/types';
const compiled = createRequire(import.meta.url);
const { PrismaService } = compiled(
  '../dist/database/prisma.service.js',
) as typeof import('../dist/database/prisma.service.js');
const { validateEnvironment } = compiled(
  '../dist/config/environment.js',
) as typeof import('../dist/config/environment.js');
type Actor = { id: string; email: string; cookie: string };
const run = randomUUID().replaceAll('-', ''),
  database = 'ventro_org_it_' + run;
const origin = 'http://127.0.0.1:3000',
  password = 'Platform integration ' + run;
const servers: Array<{ child: ChildProcess; url: string }> = [];
let db: InstanceType<typeof PrismaService>,
  admin: Client,
  passwordHash: string,
  created = false,
  sequence = 0;
let operator: Actor,
  owner: Actor,
  manager: Actor,
  participant: Actor,
  foreign: Actor,
  unverified: Actor;
const future = () => new Date(Date.now() + 7 * 86400000).toISOString();
function call(
  actor: Actor | undefined,
  method: 'get' | 'post' | 'patch',
  path: string,
  body?: object,
  server = servers.length - 1,
) {
  const operation = request(servers[server]!.url)
    [method]('/api/v1/' + path)
    .set('Origin', origin)
    .set('X-Ventro-CSRF', '1');
  if (actor) operation.set('Cookie', actor.cookie);
  if (method !== 'get') operation.send(body ?? {});
  return operation;
}
async function start() {
  const child = fork(resolve('test/integration-server.mjs'), [], {
    env: process.env,
    execArgv: [],
    silent: true,
  });
  child.stdout?.resume();
  child.stderr?.resume();
  const server = { child, url: '' };
  servers.push(server);
  server.url = await new Promise<string>((done, reject) => {
    const timer = setTimeout(() => reject(Error('Owned platform API startup timeout')), 60000);
    child.once('message', (value: { port?: number }) => {
      clearTimeout(timer);
      if (typeof value?.port === 'number') done('http://127.0.0.1:' + value.port);
      else reject(Error('Invalid readiness'));
    });
    child.once('exit', () => {
      clearTimeout(timer);
      reject(Error('Owned API exited'));
    });
  });
}
async function person(verified = true, platform = false) {
  const row = await db.user.create({
    data: {
      email: 'phase9-' + run + '-' + ++sequence + '@example.test',
      name: 'Phase 9 fixture ' + sequence,
      passwordHash,
      emailVerifiedAt: verified ? new Date() : null,
      platformRole: platform ? 'PLATFORM_ADMIN' : 'USER',
    },
  });
  const result = await call(undefined, 'post', 'auth/login', { email: row.email, password }).expect(
    200,
  );
  return {
    id: row.id,
    email: row.email,
    cookie: (result.headers['set-cookie'] as unknown as string[])[0]!.split(';')[0]!,
  };
}
async function organization() {
  return db.organization.create({
    data: {
      approvalStatus: 'APPROVED', // Previously reviewed isolated fixture; normal API creations remain unapproved.

      name: 'Phase9 workspace ' + ++sequence,
      slug: 'phase9-' + randomUUID(),
      members: { create: { userId: owner.id, role: 'OWNER' } },
    },
  });
}
async function event(organizationId: string, published = false) {
  const category = await db.eventCategory.create({
    data: { organizationId, name: 'Phase9 category ' + ++sequence },
  });
  return db.event.create({
    data: {
      approvalStatus: 'APPROVED', // Previously reviewed isolated fixture; normal API creations remain unapproved.

      organizationId,
      title: 'Phase9 event ' + ++sequence,
      slug: 'phase9-' + randomUUID(),
      description: 'A persisted isolated event used for actual platform integration tests.',
      venue: 'Amman',
      categoryId: category.id,
      startsAt: new Date(Date.now() + 86400000),
      endsAt: new Date(Date.now() + 90000000),
      status: published ? 'PUBLISHED' : 'DRAFT',
      visibility: 'PUBLIC',
      registrationForm: { create: { status: 'PUBLISHED' } },
    },
  });
}
const grant = (plan = 'PRO', revision = 0) => ({
  plan,
  revision,
  state: 'ACTIVE',
  endsAt: future(),
  reason: 'Isolated manual access grant; no payment',
});
const enroll = (slug: string, email: string) =>
  call(undefined, 'post', 'events/' + slug + '/registrations', {
    registrationType: 'GUEST',
    guestName: 'Fixture guest',
    guestEmail: email,
    locale: 'en',
    answers: {},
  });

describe('Phase 9 platform administration and billing foundation on two real API processes', () => {
  beforeAll(async () => {
    config({ path: resolve('../../.env'), quiet: true });
    const url = new URL(process.env.DATABASE_URL!);
    if (
      process.env.NODE_ENV === 'production' ||
      !['localhost', '127.0.0.1'].includes(url.hostname) ||
      !/^ventro_org_it_[a-f0-9]{32}$/.test(database)
    )
      throw Error('Only an owned local fixture database is allowed');
    admin = new Client({ connectionString: url.href });
    await admin.connect();
    await admin.query('CREATE DATABASE "' + database + '"');
    created = true;
    url.pathname = '/' + database;
    Object.assign(process.env, {
      DATABASE_URL: url.href,
      NODE_ENV: 'test',
      MONETIZATION_ENABLED: 'true', // Preserve coverage of future plan limits; free launch is tested separately.
      WEB_ORIGINS: origin,
      AUTH_APP_URL: origin,
      AUTH_RATE_NAMESPACE: 'phase9-it-' + run,
      LOG_LEVEL: 'silent',
      SMTP_HOST: '127.0.0.1',
      SMTP_PORT: '1025',
      SMTP_USER: '',
      SMTP_PASSWORD: '',
      SMTP_SECURE: 'false',
      SMTP_REQUIRE_TLS: 'false',
      SMTP_FROM: 'no-reply@ventro.test',
      BILLING_PLAN_LIMITS: JSON.stringify({
        FREE: { publishedEvents: 2, members: 2, registrationsPerEvent: 2 },
        PRO: { publishedEvents: 4, members: 4, registrationsPerEvent: 4 },
        BUSINESS: { publishedEvents: 6, members: 6, registrationsPerEvent: 6 },
      }),
    });
    execFileSync(
      process.execPath,
      [compiled.resolve('prisma/build/index.js'), 'migrate', 'deploy'],
      { env: process.env, stdio: 'pipe', timeout: 90000 },
    );
    db = new PrismaService(new ConfigService(validateEnvironment(process.env)));
    passwordHash = await hash(password, { type: argon2id });
    await start();
    await start();
    operator = await person(true, true);
    owner = await person();
    manager = await person();
    participant = await person();
    foreign = await person();
    unverified = await person(false);
  }, 120000);
  afterAll(async () => {
    for (const { child } of servers)
      if (child.exitCode === null)
        await new Promise<void>((done) => {
          const timer = setTimeout(() => child.kill(), 15000);
          child.once('exit', () => {
            clearTimeout(timer);
            done();
          });
          if (child.connected) child.send('stop');
          else child.kill();
        });
    await db?.onModuleDestroy();
    if (created) await admin.query('DROP DATABASE "' + database + '" WITH (FORCE)');
    await admin?.end();
  }, 45000);

  it('rejects anonymous, unverified, ordinary and organization-owner access across every platform resource', async () => {
    for (const resource of [
      'statistics',
      'manage/users',
      'manage/organizations',
      'manage/events',
      'manage/reports',
      'manage/support',
      'manage/subscriptions',
      'manage/audit',
    ]) {
      await call(undefined, 'get', 'platform/' + resource).expect(401);
      await call(owner, 'get', 'platform/' + resource).expect(403);
    }
    await call(unverified, 'get', 'platform/statistics').expect(403);
    await call(operator, 'get', 'platform/manage/passwords').expect(404);
    await call(operator, 'get', 'platform/manage/users?page=0').expect(400);
    await call(operator, 'get', 'platform/manage/users?state=INVALID').expect(400);
    await request(servers[0]!.url)
      .patch('/api/v1/platform/users/' + owner.id + '/status')
      .set('Cookie', operator.cookie)
      .send({ status: 'DISABLED', reason: 'CSRF rejected' })
      .expect(403);
    await call(operator, 'patch', 'platform/users/' + owner.id + '/status', {
      status: 'DISABLED',
      reason: 'No role escalation',
      platformRole: 'PLATFORM_ADMIN',
    }).expect(400);
  });
  it('returns real database statistics and safe paginated searchable user records', async () => {
    const actual = platformStatisticsSchema.parse(
      (await call(operator, 'get', 'platform/statistics').expect(200)).body,
    );
    expect(actual.users).toBe(await db.user.count());
    expect(actual.registrations).toBe(
      await db.registration.count({ where: { status: 'CONFIRMED' } }),
    );
    expect(actual.paymentsEnabled).toBe(false);
    await db.user.createMany({
      data: Array.from({ length: 28 }, (_, i) => ({
        email: `page-${i}-${run}@example.test`,
        name: 'Pagination fixture',
        passwordHash,
      })),
    });
    const first = platformListSchemas.users.parse(
      (await call(operator, 'get', 'platform/manage/users?q=Pagination').expect(200)).body,
    );
    const second = platformListSchemas.users.parse(
      (await call(operator, 'get', 'platform/manage/users?q=Pagination&page=2').expect(200)).body,
    );
    expect(first.total).toBe(28);
    expect(first.items).toHaveLength(25);
    expect(second.items).toHaveLength(3);
    expect(new Set([...first.items, ...second.items].map((x) => x.id)).size).toBe(28);
    expect(JSON.stringify(first)).not.toMatch(/passwordHash|credentialVersion|tokenHash/);
  });
  it('protects self-administration and last active owners, revokes disabled sessions and audits changes', async () => {
    const org = await organization();
    await call(operator, 'patch', 'platform/users/' + operator.id + '/status', {
      status: 'DISABLED',
      reason: 'Cannot self disable',
    }).expect(409);
    await call(operator, 'patch', 'platform/users/' + owner.id + '/status', {
      status: 'DISABLED',
      reason: 'Owner must transfer ownership',
    }).expect(409);
    expect(await db.organizationMember.count({ where: { organizationId: org.id } })).toBe(1);
    const expiresAt = new Date(Date.now() + 600000);
    await db.passwordResetToken.create({
      data: {
        userId: participant.id,
        tokenHash: randomUUID().replaceAll('-', '').repeat(2),
        expiresAt,
      },
    });
    await db.emailVerificationToken.create({
      data: {
        userId: participant.id,
        tokenHash: randomUUID().replaceAll('-', '').repeat(2),
        expiresAt,
      },
    });
    await call(operator, 'patch', 'platform/users/' + participant.id + '/status', {
      status: 'DISABLED',
      reason: 'Account security review',
    }).expect(200);
    await call(participant, 'get', 'auth/session').expect(401);
    expect(await db.session.count({ where: { userId: participant.id } })).toBe(0);
    expect(await db.passwordResetToken.count({ where: { userId: participant.id } })).toBe(0);
    expect(await db.emailVerificationToken.count({ where: { userId: participant.id } })).toBe(0);
    await call(foreign, 'get', 'auth/session').expect(200);
    await call(operator, 'patch', 'platform/users/' + participant.id + '/status', {
      status: 'ACTIVE',
      reason: 'Review completed safely',
    }).expect(200);
    await call(participant, 'get', 'auth/session').expect(401);
    expect(await db.auditLog.count({ where: { action: 'PLATFORM_ACCOUNT_STATUS' } })).toBe(2);
  });
  it('rechecks live administrator role and expired credentials instead of trusting a stale session', async () => {
    const second = await person(true, true);
    await db.user.update({ where: { id: second.id }, data: { platformRole: 'USER' } });
    await call(second, 'get', 'platform/statistics').expect(403);
    await call(second, 'patch', 'platform/users/' + foreign.id + '/status', {
      status: 'DISABLED',
      reason: 'Stale role denied',
    }).expect(403);
    await db.session.updateMany({
      where: { userId: second.id },
      data: { expiresAt: new Date(Date.now() - 1000) },
    });
    await call(second, 'get', 'support').expect(401);
  });
  it('archives and restores organizations without deleting records or granting tenant membership', async () => {
    const org = await organization(),
      e = await event(org.id, true);
    await call(operator, 'get', 'organizations/' + org.id).expect(403);
    await call(operator, 'patch', 'platform/organizations/' + org.id + '/status', {
      archived: true,
      reason: 'Temporary organization review',
    }).expect(200);
    await call(owner, 'get', 'organizations/' + org.id).expect(403);
    await enroll(e.slug, 'archive-' + run + '@example.test').expect(404);
    expect(await db.event.count({ where: { organizationId: org.id } })).toBe(1);
    await call(operator, 'patch', 'platform/organizations/' + org.id + '/status', {
      archived: false,
      reason: 'Review resolved; restore access',
    }).expect(200);
    await call(owner, 'get', 'organizations/' + org.id).expect(200);
  });
  it('blocks publication and registration during moderation, then requires organizer republication', async () => {
    const org = await organization(),
      e = await event(org.id, true);
    await call(participant, 'post', 'events/' + e.slug + '/registrations', {
      registrationType: 'ACCOUNT',
      answers: {},
    }).expect(201);
    await call(owner, 'patch', 'platform/events/' + e.id + '/moderation', {
      blocked: true,
      reason: 'Owner cannot moderate platform',
    }).expect(403);
    await call(operator, 'patch', 'platform/events/' + e.id + '/moderation', {
      blocked: true,
      reason: 'Reported event under review',
    }).expect(200);
    expect(await db.notification.count({
      where: { eventId: e.id, userId: participant.id, kind: 'EVENT_UPDATED' },
    })).toBe(1);
    await call(operator, 'patch', 'platform/events/' + e.id + '/moderation', {
      blocked: true,
      reason: 'Reported event under review',
    }).expect(200);
    expect(await db.notification.count({
      where: { eventId: e.id, userId: participant.id, kind: 'EVENT_UPDATED' },
    })).toBe(1);
    await call(owner, 'post', `organizations/${org.id}/events/${e.id}/publish`).expect(409);
    await enroll(e.slug, 'blocked-' + run + '@example.test').expect(404);
    await expect(
      db.event.update({ where: { id: e.id }, data: { status: 'PUBLISHED' } }),
    ).rejects.toThrow();
    await call(operator, 'patch', 'platform/events/' + e.id + '/moderation', {
      blocked: false,
      reason: 'Event review resolved',
    }).expect(200);
    expect((await db.event.findUniqueOrThrow({ where: { id: e.id } })).status).toBe('UNPUBLISHED');
    await call(owner, 'post', `organizations/${org.id}/events/${e.id}/publish`).expect(200);
  });
  it('persists private support requests, deduplicates retries and returns administrator replies only to the requester', async () => {
    const body = {
      subject: 'Need plan assistance',
      message: 'Please review the organization access grant.',
    };
    const first = await call(owner, 'post', 'support', body).expect(201),
      retry = await call(owner, 'post', 'support', body).expect(201);
    expect(retry.body.id).toBe(first.body.id);
    await call(foreign, 'patch', 'platform/support/' + first.body.id, {
      state: 'RESOLVED',
      response: 'Forbidden response',
    }).expect(403);
    await call(operator, 'patch', 'platform/support/' + first.body.id, {
      state: 'RESOLVED',
      response: 'Your manual grant request has been reviewed.',
    }).expect(200);
    const mine = supportListSchema.parse((await call(owner, 'get', 'support').expect(200)).body);
    expect(mine.items.find((x) => x.id === first.body.id)?.response).toContain('reviewed');
    expect((await call(foreign, 'get', 'support').expect(200)).body.items).toEqual([]);
    expect(
      (
        await call(operator, 'get', 'platform/manage/support?state=RESOLVED').expect(200)
      ).body.items.some((x: { id: string }) => x.id === first.body.id),
    ).toBe(true);
    await call(owner, 'post', 'support', { ...body, userId: foreign.id }).expect(400);
  });
  it('accepts real authorized event reports, deduplicates them and supports administrator review filters', async () => {
    const org = await organization(),
      e = await event(org.id, true),
      privateEvent = await event(org.id, true);
    await db.event.update({ where: { id: privateEvent.id }, data: { visibility: 'PRIVATE' } });
    await call(foreign, 'post', 'reports', {
      eventSlug: privateEvent.slug,
      reason: 'Cannot inspect private content',
    }).expect(404);
    await call(unverified, 'post', 'reports', {
      eventSlug: e.slug,
      reason: 'Unverified reporter',
    }).expect(403);
    const report = await call(foreign, 'post', 'reports', {
      eventSlug: e.slug,
      reason: 'Please inspect this event content',
    }).expect(201);
    const retry = await call(foreign, 'post', 'reports', {
      eventSlug: e.slug,
      reason: 'Please inspect this event content',
    }).expect(201);
    expect(retry.body.id).toBe(report.body.id);
    await call(operator, 'patch', 'platform/reports/' + report.body.id, {
      state: 'IN_REVIEW',
      reviewNote: 'Review in progress with the organizer.',
    }).expect(200);
    const reports = platformListSchemas.reports.parse(
      (await call(operator, 'get', 'platform/manage/reports?state=IN_REVIEW').expect(200)).body,
    );
    expect(reports.items.some((x) => x.id === report.body.id && x.event.title === e.title)).toBe(
      true,
    );
  });
  it('exposes Free/Pro/Business entitlements, denies self-upgrades, validates terms and rejects stale grant revisions', async () => {
    const org = await organization();
    let data = billingOverviewSchema.parse(
      (await call(owner, 'get', `organizations/${org.id}/billing`).expect(200)).body,
    );
    expect(data.plan).toBe('FREE');
    expect(data.subscription).toBeNull();
    expect(data.paymentsEnabled).toBe(false);
    expect(data.provider).toBeNull();
    expect(data.entitlements.certificates).toBe(true);
    await call(foreign, 'get', `organizations/${org.id}/billing`).expect(403);
    await db.organizationMember.create({
      data: { organizationId: org.id, userId: manager.id, role: 'EVENT_MANAGER' },
    });
    await call(manager, 'get', `organizations/${org.id}/billing`).expect(403);
    await call(owner, 'patch', 'platform/subscriptions/' + org.id, grant()).expect(403);
    await call(operator, 'patch', 'platform/subscriptions/' + org.id, {
      ...grant(),
      endsAt: new Date(Date.now() + 400 * 86400000).toISOString(),
    }).expect(400);
    await call(operator, 'patch', 'platform/subscriptions/' + org.id, {
      ...grant(),
      paid: true,
    }).expect(400);
    await call(operator, 'patch', 'platform/subscriptions/' + org.id, grant()).expect(200);
    await call(operator, 'patch', 'platform/subscriptions/' + org.id, grant('BUSINESS')).expect(
      409,
    );
    data = billingOverviewSchema.parse(
      (await call(owner, 'get', `organizations/${org.id}/billing`).expect(200)).body,
    );
    expect(data.plan).toBe('PRO');
    expect(data.history.total).toBe(1);
    expect(data.source).toBe('MANUAL');
    const adminView = billingOverviewSchema.parse(
      (await call(operator, 'get', 'platform/subscriptions/' + org.id).expect(200)).body,
    );
    expect(adminView.usage).toEqual(data.usage);
  });
  it('falls back to Free for expired/past-due grants, preserves over-limit records and records cancellation once', async () => {
    const org = await organization();
    await call(operator, 'patch', 'platform/subscriptions/' + org.id, grant('BUSINESS')).expect(
      200,
    );
    for (let i = 0; i < 3; i++) await event(org.id, true);
    await call(owner, 'post', `organizations/${org.id}/billing/cancel`, {
      reason: 'No continuation requested',
    }).expect(201);
    await call(owner, 'post', `organizations/${org.id}/billing/cancel`, {
      reason: 'Repeated cancellation request',
    }).expect(201);
    expect(await db.subscriptionChange.count({ where: { organizationId: org.id } })).toBe(2);
    expect(
      (await call(owner, 'get', `organizations/${org.id}/billing`).expect(200)).body.plan,
    ).toBe('BUSINESS');
    await db.organizationSubscription.update({
      where: { organizationId: org.id },
      data: { endsAt: new Date(Date.now() - 1000) },
    });
    const expired = billingOverviewSchema.parse(
      (await call(owner, 'get', `organizations/${org.id}/billing`).expect(200)).body,
    );
    expect(expired.plan).toBe('FREE');
    expect(expired.usage.publishedEvents).toBe(3);
    const next = await event(org.id);
    await call(owner, 'post', `organizations/${org.id}/events/${next.id}/publish`).expect(409);
    await call(owner, 'get', `organizations/${org.id}/events`).expect(200);
    await db.organizationSubscription.update({
      where: { organizationId: org.id },
      data: { state: 'PAST_DUE', endsAt: new Date(future()) },
    });
    expect(
      (await call(owner, 'get', `organizations/${org.id}/billing`).expect(200)).body.plan,
    ).toBe('FREE');
  });
  it('serializes competing publications across two API processes at the plan boundary', async () => {
    const org = await organization();
    await event(org.id, true);
    const first = await event(org.id),
      second = await event(org.id);
    const requests = await Promise.all([
      call(owner, 'post', `organizations/${org.id}/events/${first.id}/publish`, {}, 0),
      call(owner, 'post', `organizations/${org.id}/events/${second.id}/publish`, {}, 1),
    ]);
    expect(requests.map((response) => response.status).sort()).toEqual([200, 409]);
    expect(await db.event.count({ where: { organizationId: org.id, status: 'PUBLISHED' } })).toBe(
      2,
    );
  });
  it('enforces member limits during invite acceptance without deleting or promoting existing memberships', async () => {
    const org = await organization();
    const invitation = await call(owner, 'post', `organizations/${org.id}/invitations`, {
      email: foreign.email,
      role: 'PARTICIPANT',
    }).expect(201);
    await db.organizationMember.create({
      data: { organizationId: org.id, userId: manager.id, role: 'EVENT_MANAGER' },
    });
    await call(foreign, 'post', `organizations/invitations/${invitation.body.id}/accept`).expect(
      409,
    );
    expect(await db.organizationMember.count({ where: { organizationId: org.id } })).toBe(2);
    await call(operator, 'patch', 'platform/subscriptions/' + org.id, grant()).expect(200);
    await call(foreign, 'post', `organizations/invitations/${invitation.body.id}/accept`).expect(
      200,
    );
    expect(await db.organizationMember.count({ where: { organizationId: org.id } })).toBe(3);
  });
  it('prevents concurrent guest registration overbooking at the plan cap and retains existing secure tickets', async () => {
    const org = await organization(),
      e = await event(org.id, true);
    const first = await enroll(e.slug, 'first-' + run + '@example.test').expect(201);
    const results = await Promise.all([
      enroll(e.slug, 'second-' + run + '@example.test'),
      enroll(e.slug, 'third-' + run + '@example.test'),
    ]);
    expect(results.map((x) => x.status).sort()).toEqual([201, 409]);
    expect(await db.registration.count({ where: { eventId: e.id } })).toBe(2);
    expect(await db.ticket.count({ where: { registration: { eventId: e.id } } })).toBe(2);
    expect(JSON.stringify(first.body)).not.toContain('tokenHash');
    await call(owner, 'post', 'events/' + e.slug + '/registrations', {
      registrationType: 'ACCOUNT',
      answers: {},
    }).expect(409);
    await call(operator, 'patch', 'platform/subscriptions/' + org.id, grant()).expect(200);
    await call(owner, 'post', 'events/' + e.slug + '/registrations', {
      registrationType: 'ACCOUNT',
      answers: {},
    }).expect(201);
    expect(await db.registration.count({ where: { eventId: e.id } })).toBe(3);
  });
  it('projects authorized audit records without network hashes or arbitrary metadata and audits access itself', async () => {
    await db.auditLog.create({
      data: {
        action: 'LEGACY_SECRET_METADATA',
        metadata: { secret: 'fixture-must-not-leak' },
        networkHash: 'a'.repeat(64),
      },
    });
    const view = platformListSchemas.audit.parse(
      (await call(operator, 'get', 'platform/manage/audit?q=LEGACY_SECRET_METADATA').expect(200))
        .body,
    );
    expect(view.total).toBe(1);
    expect(JSON.stringify(view)).not.toMatch(/fixture-must-not-leak|networkHash|metadata/);
    expect(
      await db.auditLog.count({
        where: { action: 'PLATFORM_AUDIT_ACCESSED', actorId: operator.id },
      }),
    ).toBeGreaterThan(0);
  });
});

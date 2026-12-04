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
import { analyticsSchema, notificationListSchema, deliveryHistorySchema } from '@ventro/types';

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
  password = 'Notifications analytics integration ' + run;
const servers: Array<{ child: ChildProcess; url: string }> = [];
let db: InstanceType<typeof PrismaService>, admin: Client, passwordHash: string;
let owner: Actor,
  manager: Actor,
  staff: Actor,
  participant: Actor,
  foreign: Actor,
  unverified: Actor;
let created = false,
  sequence = 0;
const past = (hours = 1) => new Date(Date.now() - hours * 3600000);
const key = () => randomUUID().replaceAll('-', '').repeat(2);
function call(
  actor: Actor | undefined,
  method: 'get' | 'post' | 'patch',
  path: string,
  body?: object,
) {
  const operation = request(servers.at(-1)!.url)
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
    const timer = setTimeout(() => reject(Error('Owned notifications API startup timeout')), 60000);
    child.once('message', (value: { port?: number }) => {
      clearTimeout(timer);
      if (typeof value?.port === 'number') done('http://127.0.0.1:' + value.port);
      else reject(Error('Invalid owned API readiness'));
    });
    child.once('exit', () => {
      clearTimeout(timer);
      reject(Error('Owned API exited before readiness'));
    });
  });
}
async function stop() {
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
  servers.length = 0;
}
async function person(verified = true) {
  const user = await db.user.create({
    data: {
      email: 'phase8-' + run + '-' + ++sequence + '@example.test',
      name: 'Phase 8 fixture participant',
      passwordHash,
      emailVerifiedAt: verified ? new Date() : null,
    },
  });
  const result = await call(undefined, 'post', 'auth/login', {
    email: user.email,
    password,
  }).expect(200);
  return {
    id: user.id,
    email: user.email,
    cookie: (result.headers['set-cookie'] as unknown as string[])[0]!.split(';')[0]!,
  };
}
async function organization(timezone = 'Asia/Amman', actor = owner) {
  return db.organization.create({
    data: {
      approvalStatus: 'APPROVED', // Previously reviewed isolated fixture; normal API creations remain unapproved.

      name: 'Phase8 workspace ' + ++sequence,
      slug: 'phase8-' + randomUUID(),
      timezone,
      members: {
        create: [
          { userId: actor.id, role: 'OWNER' },
          ...(actor.id === owner.id
            ? [
                { userId: manager.id, role: 'EVENT_MANAGER' as const },
                { userId: staff.id, role: 'CHECK_IN_STAFF' as const },
              ]
            : []),
        ],
      },
    },
  });
}
async function event(org: string, capacity: number | null = null, upcoming = false) {
  return db.event.create({
    data: {
      approvalStatus: 'APPROVED', // Previously reviewed isolated fixture; normal API creations remain unapproved.

      organizationId: org,
      title: 'Phase8 event ' + ++sequence,
      description: 'A real persisted event used only by isolated integration tests.',
      venue: 'Amman',
      slug: 'phase8-' + randomUUID(),
      status: 'PUBLISHED',
      visibility: 'PUBLIC',
      capacity,
      startsAt: upcoming ? new Date(Date.now() + 4 * 3600000) : past(2),
      endsAt: upcoming ? new Date(Date.now() + 5 * 3600000) : past(),
      registrationForm: { create: { status: 'PUBLISHED' } },
    },
  });
}
async function enrollment(
  eventId: string,
  actor: Actor | null,
  createdAt = past(),
  status: 'CONFIRMED' | 'CANCELLED' = 'CONFIRMED',
) {
  return db.registration.create({
    data: {
      eventId,
      userId: actor?.id,
      attendeeName: 'Analytics fixture',
      attendeeEmail: actor?.email ?? 'guest-' + randomUUID() + '@example.test',
      status,
      createdAt,
      ticket: { create: { tokenHash: key(), credential: randomUUID() } },
    },
    include: { ticket: true },
  });
}
async function waitFor<T>(read: () => Promise<T>, accept: (value: T) => boolean) {
  const deadline = Date.now() + 25000;
  while (Date.now() < deadline) {
    const value = await read();
    if (accept(value)) return value;
    await new Promise((done) => setTimeout(done, 150));
  }
  throw Error('Timed out waiting for actual persisted notification/worker state');
}
const analytics = (org: string, query = '') =>
  'organizations/' + org + '/dashboard/analytics' + query;
const notification = (userId: string, org: string, index: number, createdAt = past()) => ({
  userId,
  organizationId: org,
  kind: 'EVENT_UPDATED' as const,
  title: 'Fixture ' + index,
  body: 'Notification fixture',
  actionUrl: '/en/tickets',
  dedupeKey: 'phase8:' + randomUUID(),
  createdAt,
});

describe('Phase 8 notifications and analytics using isolated PostgreSQL, Redis and local SMTP', () => {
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
      WEB_ORIGINS: origin,
      AUTH_APP_URL: origin,
      AUTH_RATE_NAMESPACE: 'phase8-it-' + run,
      LOG_LEVEL: 'silent',
      SMTP_HOST: '127.0.0.1',
      SMTP_PORT: '1025',
      SMTP_USER: '',
      SMTP_PASSWORD: '',
      SMTP_SECURE: 'false',
      SMTP_REQUIRE_TLS: 'false',
      SMTP_FROM: 'no-reply@ventro.test',
      EMAIL_REMINDER_HOURS: '24',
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
    owner = await person();
    manager = await person();
    staff = await person();
    participant = await person();
    foreign = await person();
    unverified = await person(false);
  }, 120000);
  afterAll(async () => {
    await stop();
    await db?.onModuleDestroy();
    if (created) await admin.query('DROP DATABASE "' + database + '" WITH (FORCE)');
    await admin?.end();
  }, 45000);

  it('isolates personal notifications, bounds cursors, preserves unread counts and denies invalid sessions/CSRF', async () => {
    const org = await organization(),
      other = await organization('UTC', foreign);
    await db.notification.createMany({
      data: Array.from({ length: 29 }, (_, index) => notification(participant.id, org.id, index)),
    });
    const outside = await db.notification.create({ data: notification(foreign.id, org.id, 100) });
    const second = await db.notification.create({
      data: notification(participant.id, other.id, 200),
    });
    const unsafe = await db.notification.create({
      data: {
        ...notification(participant.id, org.id, 201),
        actionUrl: 'https://attacker.example/steal',
      },
    });
    await call(undefined, 'get', 'notifications').expect(401);
    await call(unverified, 'get', 'notifications').expect(403);
    await call(participant, 'get', 'notifications?limit=101').expect(400);
    await call(participant, 'get', 'notifications?cursor=' + outside.id).expect(404);
    const first = notificationListSchema.parse(
      (await call(participant, 'get', 'notifications?organizationId=' + org.id).expect(200)).body,
    );
    expect(first.items).toHaveLength(25);
    expect(first.unreadCount).toBe(30);
    expect(first.nextCursor).not.toBeNull();
    const next = notificationListSchema.parse(
      (
        await call(
          participant,
          'get',
          'notifications?organizationId=' + org.id + '&cursor=' + first.nextCursor,
        ).expect(200)
      ).body,
    );
    expect(next.items).toHaveLength(5);
    expect(new Set([...first.items, ...next.items].map((row) => row.id)).size).toBe(30);
    expect([...first.items, ...next.items].find((row) => row.id === unsafe.id)!.actionUrl).toBe('');
    await call(foreign, 'patch', 'notifications/' + second.id, { read: true }).expect(404);
    await request(servers.at(-1)!.url)
      .patch('/api/v1/notifications/' + second.id)
      .set('Cookie', participant.cookie)
      .send({ read: true })
      .expect(403);
    await call(participant, 'patch', 'notifications/' + second.id, {
      read: true,
      userId: foreign.id,
    }).expect(400);
    await call(participant, 'patch', 'notifications/' + second.id, { read: true }).expect(200);
    const readAt = (await db.notification.findUniqueOrThrow({ where: { id: second.id } })).readAt;
    await call(participant, 'patch', 'notifications/' + second.id, { read: true }).expect(200);
    expect((await db.notification.findUniqueOrThrow({ where: { id: second.id } })).readAt).toEqual(
      readAt,
    );
    await call(participant, 'patch', 'notifications/' + second.id, { read: false }).expect(200);
    await call(participant, 'post', 'notifications/read-all', { organizationId: org.id }).expect(
      200,
    );
    expect(
      (
        await call(
          participant,
          'get',
          'notifications?organizationId=' + org.id + '&filter=UNREAD',
        ).expect(200)
      ).body.items,
    ).toEqual([]);
    expect(
      (await db.notification.findUniqueOrThrow({ where: { id: second.id } })).readAt,
    ).toBeNull();
    expect(
      (await db.notification.findUniqueOrThrow({ where: { id: outside.id } })).readAt,
    ).toBeNull();
    const fresh = await db.notification.create({
      data: notification(participant.id, org.id, 999, new Date()),
    });
    expect(
      (await db.notification.findUniqueOrThrow({ where: { id: fresh.id } })).readAt,
    ).toBeNull();
    await db.session.updateMany({ where: { userId: unverified.id }, data: { expiresAt: past() } });
    await call(unverified, 'get', 'notifications').expect(401);
  });

  it('persists only the four email preferences and provides private, bounded seven-day delivery metadata', async () => {
    expect((await call(participant, 'get', 'notifications/preferences').expect(200)).body).toEqual({
      registrationEmail: true,
      eventEmail: true,
      certificateEmail: true,
      invitationEmail: true,
    });
    await call(participant, 'patch', 'notifications/preferences', {
      eventEmail: false,
      certificateEmail: false,
    }).expect(200);
    expect(
      (await call(participant, 'get', 'notifications/preferences').expect(200)).body.eventEmail,
    ).toBe(false);
    await call(participant, 'patch', 'notifications/preferences', { userId: foreign.id }).expect(
      400,
    );
    await call(participant, 'patch', 'notifications/preferences', { eventEmail: 'false' }).expect(
      400,
    );
    const data = {
      userId: participant.id,
      kind: 'PASSWORD_CHANGED' as const,
      status: 'FAILED' as const,
      attempts: 8,
      encryptedPayload: '',
      lastFailureCode: 'SMTP_550',
      expiresAt: new Date(Date.now() + 86400000),
    };
    await db.emailOutbox.createMany({ data: Array.from({ length: 27 }, () => ({ ...data })) });
    const secret = await db.emailOutbox.create({ data: { ...data, userId: foreign.id } });
    await db.emailOutbox.create({ data: { ...data, createdAt: past(8 * 24) } });
    const first = deliveryHistorySchema.parse(
      (await call(participant, 'get', 'notifications/deliveries').expect(200)).body,
    );
    expect(first.items).toHaveLength(25);
    expect(first.retentionDays).toBe(7);
    const second = deliveryHistorySchema.parse(
      (
        await call(
          participant,
          'get',
          'notifications/deliveries?cursor=' + first.nextCursor,
        ).expect(200)
      ).body,
    );
    expect(second.items).toHaveLength(2);
    expect(JSON.stringify(first)).not.toMatch(
      /encryptedPayload|tokenHash|providerMessageId|@example/,
    );
    expect(first.items[0]).toMatchObject({
      status: 'FAILED',
      attempts: 8,
      lastFailureCode: 'SMTP_550',
      providerAcceptedAt: null,
    });
    await call(participant, 'get', 'notifications/deliveries?cursor=' + secret.id).expect(404);
  });

  it('creates registration, update and cancellation inbox items despite email opt-out, without duplicate campaign fan-out', async () => {
    const org = await organization(),
      row = await event(org.id, 10, true);
    await call(participant, 'patch', 'notifications/preferences', {
      registrationEmail: false,
      eventEmail: false,
    }).expect(200);
    const booking = await call(participant, 'post', 'events/' + row.slug + '/registrations', {
      registrationType: 'ACCOUNT',
      answers: {},
    }).expect(201);
    expect(booking.body.emailNotificationQueued).toBe(false);
    expect(
      await db.notification.count({
        where: { userId: participant.id, eventId: row.id, kind: 'REGISTRATION_CONFIRMED' },
      }),
    ).toBe(1);
    await call(owner, 'patch', 'organizations/' + org.id + '/events/' + row.id, {
      title: 'Updated notification fixture',
      category: 'Integration',
    }).expect(200);
    await waitFor(
      () => db.notification.count({ where: { eventId: row.id, kind: 'EVENT_UPDATED' } }),
      (count) => count === 1,
    );
    await call(owner, 'post', 'organizations/' + org.id + '/events/' + row.id + '/cancel').expect(
      200,
    );
    await waitFor(
      () => db.notification.count({ where: { eventId: row.id, kind: 'EVENT_CANCELLED' } }),
      (count) => count === 1,
    );
    expect(await db.emailOutbox.count({ where: { registrationId: booking.body.id } })).toBe(0);
    expect(await db.notification.count({ where: { eventId: row.id } })).toBe(3);
  });

  it('discovers reminders after restart and keeps their inbox records idempotent with email disabled', async () => {
    const org = await organization(),
      row = await event(org.id, null, true);
    await call(participant, 'patch', 'notifications/preferences', {
      registrationEmail: false,
      eventEmail: false,
    }).expect(200);
    await call(participant, 'post', 'events/' + row.slug + '/registrations', {
      registrationType: 'ACCOUNT',
      answers: {},
    }).expect(201);
    await stop();
    await start();
    await start();
    await waitFor(
      () => db.notification.count({ where: { eventId: row.id, kind: 'EVENT_REMINDER' } }),
      (count) => count === 1,
    );
    const campaign = await waitFor(
      () => db.emailCampaign.findFirst({ where: { eventId: row.id, kind: 'EVENT_REMINDER' } }),
      (value) => !!value?.completedAt,
    );
    expect(campaign!.scheduledStart).toEqual(row.startsAt);
    await call(foreign, 'patch', 'notifications/preferences', {
      registrationEmail: false,
      eventEmail: false,
    }).expect(200);
    await call(foreign, 'post', 'events/' + row.slug + '/registrations', {
      registrationType: 'ACCOUNT',
      answers: {},
    }).expect(201);
    expect(
      await db.notification.count({
        where: { eventId: row.id, userId: foreign.id, kind: 'EVENT_REMINDER' },
      }),
    ).toBe(1);
    await db.emailCampaign.update({
      where: { id: campaign!.id },
      data: { completedAt: null, cursorRegistrationId: null },
    });
    await waitFor(
      () => db.emailCampaign.findUnique({ where: { id: campaign!.id } }),
      (value) => !!value?.completedAt,
    );
    expect(
      await db.notification.count({ where: { eventId: row.id, kind: 'EVENT_REMINDER' } }),
    ).toBe(2);
    expect(await db.emailOutbox.count({ where: { registration: { eventId: row.id } } })).toBe(0);
  });

  it('honors invitation preferences and records actual local SMTP acceptance without claiming inbox delivery', async () => {
    const org = await organization();
    await call(foreign, 'patch', 'notifications/preferences', { invitationEmail: false }).expect(
      200,
    );
    const suppressed = await call(owner, 'post', 'organizations/' + org.id + '/invitations', {
      email: foreign.email,
      role: 'EVENT_MANAGER',
    }).expect(201);
    expect(
      await db.notification.count({
        where: { userId: foreign.id, organizationId: org.id, kind: 'ORGANIZATION_INVITATION' },
      }),
    ).toBe(1);
    expect(await db.emailOutbox.count({ where: { invitationId: suppressed.body.id } })).toBe(0);
    await call(foreign, 'patch', 'notifications/preferences', { invitationEmail: true }).expect(
      200,
    );
    const org2 = await organization();
    const accepted = await call(owner, 'post', 'organizations/' + org2.id + '/invitations', {
      email: foreign.email,
      role: 'EVENT_MANAGER',
    }).expect(201);
    const delivered = await waitFor(
      () => db.emailOutbox.findFirst({ where: { invitationId: accepted.body.id } }),
      (row) => row?.status === 'SENT',
    );
    expect(delivered!.userId).toBe(foreign.id);
    expect(delivered!.providerAcceptedAt).not.toBeNull();
    expect(delivered!.encryptedPayload).toBe('');
    const inbox = await db.notification.findFirstOrThrow({
      where: { userId: foreign.id, organizationId: org2.id },
    });
    expect(inbox.emailedAt).toEqual(delivered!.providerAcceptedAt);
    const messages = (await fetch(
      'http://127.0.0.1:8025/api/v1/search?query=' + encodeURIComponent('to:' + foreign.email),
    ).then((r) => r.json())) as { messages: Array<{ ID: string; Subject: string }> };
    expect(messages.messages).toHaveLength(1);
    expect(messages.messages[0]!.Subject).toBe('Your VENTRO team invitation');
    const captured = (await fetch(
      'http://127.0.0.1:8025/api/v1/message/' + messages.messages[0]!.ID,
    ).then((r) => r.json())) as { Text: string };
    expect(captured.Text).toContain(org2.name);
    const history = (
      await call(foreign, 'get', 'notifications/deliveries?organizationId=' + org2.id).expect(200)
    ).body;
    expect(history.items).toHaveLength(1);
    expect(history.items[0].providerAcceptedAt).toBe(delivered!.providerAcceptedAt!.toISOString());
    expect(
      (await call(owner, 'get', 'notifications/deliveries?organizationId=' + org2.id).expect(200))
        .body.items,
    ).toEqual([]);
  });

  it('derives attendance, capacity, poll participation and valid awards from the same registration cohort', async () => {
    const org = await organization(),
      row = await event(org.id, 10),
      unlimited = await event(org.id),
      cancelled = await event(org.id, 20);
    await db.event.update({ where: { id: cancelled.id }, data: { status: 'CANCELLED' } });
    const a = await enrollment(row.id, participant),
      b = await enrollment(row.id, null),
      c = await enrollment(row.id, foreign);
    const revoked = await enrollment(row.id, null),
      old = await enrollment(row.id, null, past(40 * 24));
    await enrollment(row.id, null, past(), 'CANCELLED');
    await enrollment(row.id, null, new Date(Date.now() + 86400000));
    await enrollment(unlimited.id, participant);
    await enrollment(cancelled.id, participant);
    const session = await db.eventSession.create({
      data: { eventId: row.id, title: 'Attendance session', startsAt: past(2), endsAt: past() },
    });
    for (const ticket of [a.ticket!, old.ticket!, revoked.ticket!])
      await call(
        staff,
        'post',
        'organizations/' + org.id + '/events/' + row.id + '/check-in/scan',
        { credential: ticket.credential },
      ).expect(200);
    for (const ticket of [a.ticket!, b.ticket!])
      await call(
        staff,
        'post',
        'organizations/' + org.id + '/events/' + row.id + '/check-in/scan',
        { credential: ticket.credential, sessionId: session.id },
      ).expect(200);
    await db.ticket.update({ where: { id: revoked.ticket!.id }, data: { revokedAt: new Date() } });
    const poll = await db.poll.create({
      data: {
        eventId: row.id,
        question: 'Actual fixture poll',
        createdById: owner.id,
        status: 'CLOSED',
        multiple: true,
        options: { create: [{ label: 'A' }, { label: 'B' }] },
      },
      include: { options: true },
    });
    await db.pollVote.createMany({
      data: poll.options.map((option) => ({
        pollId: poll.id,
        optionId: option.id,
        userId: participant.id,
      })),
    });
    const draft = await db.poll.create({
      data: {
        eventId: row.id,
        question: 'Private draft fixture',
        createdById: owner.id,
        options: { create: { label: 'Draft' } },
      },
      include: { options: true },
    });
    await db.pollVote.create({
      data: { pollId: draft.id, optionId: draft.options[0]!.id, userId: foreign.id },
    });
    const template = await call(
      owner,
      'post',
      'organizations/' + org.id + '/events/' + row.id + '/certificate-templates',
      { name: 'Attendance', learningHours: 2, requiresEventCheckIn: true },
    ).expect(201);
    await call(
      owner,
      'post',
      'organizations/' +
        org.id +
        '/events/' +
        row.id +
        '/certificate-templates/' +
        template.body.id +
        '/issue',
    ).expect(200);
    await waitFor(
      () => db.certificate.count({ where: { eventId: row.id, status: 'GENERATED' } }),
      (count) => count === 2,
    );
    const data = analyticsSchema.parse(
      (await call(owner, 'get', analytics(org.id)).expect(200)).body,
    );
    expect(data.metrics).toMatchObject({
      registrations: 5,
      totalRegistrations: 7,
      cancelledRegistrations: 1,
      verifiedAttendance: 2,
      checkedIn: 1,
      attendanceRate: 40,
      sessionAttendance: 2,
      pollVotes: 2,
      pollParticipants: 1,
      eligiblePollParticipants: 2,
      pollParticipationRate: 50,
      certificates: 1,
      capacity: 10,
      occupiedCapacity: 5,
      capacityUtilization: 50,
      events: 3,
      cancelledEvents: 1,
    });
    expect(data.timeline.reduce((sum, day) => sum + day.registrations, 0)).toBe(5);
    expect(data.timeline.reduce((sum, day) => sum + day.checkins, 0)).toBe(1);
    expect(data.comparisons.find((item) => item.id === row.id)).toMatchObject({
      registrations: 4,
      verifiedAttendance: 2,
      checkIns: 1,
      certificates: 1,
    });
    const filtered = analyticsSchema.parse(
      (await call(manager, 'get', analytics(org.id, '?eventId=' + row.id)).expect(200)).body,
    );
    expect(filtered.metrics.registrations).toBe(4);
    expect(filtered.metrics.attendanceRate).toBe(50);
    await call(staff, 'get', analytics(org.id)).expect(403);
    await call(participant, 'get', analytics(org.id)).expect(403);
    await call(foreign, 'get', analytics(org.id)).expect(403);
    await call(undefined, 'get', analytics(org.id)).expect(401);
    await call(
      owner,
      'get',
      analytics(org.id, '?eventId=' + (await event((await organization('UTC', foreign)).id)).id),
    ).expect(404);
    await db.ticket.update({ where: { id: a.ticket!.id }, data: { revokedAt: new Date() } });
    expect((await call(owner, 'get', analytics(org.id)).expect(200)).body.metrics).toMatchObject({
      verifiedAttendance: 1,
      certificates: 0,
      pollVotes: 0,
    });
    expect(c.id).not.toBe(a.id);
  });

  it('exports authorized, filtered attendee records beyond one page and prevents CSV formulas and foreign access', async () => {
    const org = await organization(),
      row = await event(org.id);
    await db.registration.createMany({
      data: Array.from({ length: 30 }, (_, index) => ({
        eventId: row.id,
        attendeeEmail: 'export-' + index + '@example.test',
        attendeeName: index === 0 ? '=1+2' : 'Export fixture ' + index,
      })),
    });
    const csv = await call(
      owner,
      'get',
      'organizations/' + org.id + '/events/' + row.id + '/registrations/export',
    ).expect(200);
    expect(csv.headers['content-type']).toContain('text/csv');
    expect(csv.headers['cache-control']).toContain('no-store');
    expect(csv.headers['x-content-type-options']).toBe('nosniff');
    expect(csv.text.charCodeAt(0)).toBe(0xfeff);
    expect(csv.text).toContain('"\'=1+2"');
    expect(csv.text.split('\r\n')).toHaveLength(32);
    const filtered = await call(
      manager,
      'get',
      'organizations/' + org.id + '/events/' + row.id + '/registrations/export?q=fixture&locale=ar',
    ).expect(200);
    expect(filtered.text).toContain('"الاسم"');
    expect(filtered.text).not.toContain('=1+2');
    for (const actor of [staff, participant, foreign])
      await call(
        actor,
        'get',
        'organizations/' + org.id + '/events/' + row.id + '/registrations/export',
      ).expect(403);
    await call(
      undefined,
      'get',
      'organizations/' + org.id + '/events/' + row.id + '/registrations/export',
    ).expect(401);
    const foreignEvent = await event((await organization('UTC', foreign)).id);
    await call(
      owner,
      'get',
      'organizations/' + org.id + '/events/' + foreignEvent.id + '/registrations/export',
    ).expect(404);
    const audit = await db.auditLog.findFirstOrThrow({
      where: { organizationId: org.id, action: 'REGISTRATIONS_EXPORTED' },
    });
    expect(JSON.stringify(audit.metadata)).not.toContain('@example.test');
    expect(audit.metadata).toMatchObject({ eventId: row.id, count: 30 });
    const large = await event(org.id);
    await db.registration.createMany({
      data: Array.from({ length: 5001 }, (_, index) => ({
        eventId: large.id,
        attendeeEmail: 'large-' + index + '@example.test',
      })),
    });
    await call(
      owner,
      'get',
      'organizations/' + org.id + '/events/' + large.id + '/registrations/export',
    ).expect(400);
  });

  it('rechecks invitation opt-out before sending a queued job and deduplicates identical invitation intents', async () => {
    const org = await organization();
    await call(foreign, 'patch', 'notifications/preferences', { invitationEmail: true }).expect(
      200,
    );
    const { randomToken, tokenHash } = compiled(
      '../dist/auth/crypto.js',
    ) as typeof import('../dist/auth/crypto.js');
    const token = randomToken();
    const invitation = await db.organizationInvitation.create({
      data: {
        organizationId: org.id,
        email: foreign.email,
        role: 'EVENT_MANAGER',
        tokenHash: tokenHash(token),
        invitedById: owner.id,
        expiresAt: new Date(Date.now() + 86400000),
      },
    });
    const { EmailService } = compiled(
      '../dist/auth/email.service.js',
    ) as typeof import('../dist/auth/email.service.js');
    const service = new EmailService(
      db,
      new ConfigService(validateEnvironment(process.env)) as never,
      { warn: () => {} } as never,
      {} as never,
    );
    let deliveryId = '';
    try {
      await db.$transaction(async (tx) => {
        const first = await service.enqueueInvitation(
          tx,
          invitation,
          org,
          origin + '/en/invitations?token=' + token,
        );
        await tx.emailOutbox.update({
          where: { id: first!.id },
          data: { nextAttemptAt: new Date(Date.now() + 3600000) },
        });
        const repeated = await service.enqueueInvitation(
          tx,
          invitation,
          org,
          origin + '/en/invitations?token=' + token,
        );
        expect(repeated!.id).toBe(first!.id);
        deliveryId = first!.id;
      });
    } finally {
      await service.onModuleDestroy();
    }
    expect(
      await db.notification.count({ where: { organizationId: org.id, userId: foreign.id } }),
    ).toBe(1);
    expect(await db.emailOutbox.count({ where: { invitationId: invitation.id } })).toBe(1);
    await call(foreign, 'patch', 'notifications/preferences', { invitationEmail: false }).expect(
      200,
    );
    await db.emailOutbox.update({ where: { id: deliveryId }, data: { nextAttemptAt: past() } });
    const cancelled = await waitFor(
      () => db.emailOutbox.findUnique({ where: { id: deliveryId } }),
      (value) => value?.status === 'CANCELLED',
    );
    expect(cancelled!.providerAcceptedAt).toBeNull();
    expect(cancelled!.encryptedPayload).toBe('');
    expect(
      (
        await db.notification.findFirstOrThrow({
          where: { organizationId: org.id, userId: foreign.id },
        })
      ).emailedAt,
    ).toBeNull();
  });

  it('uses organization calendar boundaries, zero-filled days and scoped event comparison pagination', async () => {
    const org = await organization('Pacific/Kiritimati'),
      row = await event(org.id);
    const local = new Date(Date.now() + 14 * 3600000);
    const boundary =
      Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), local.getUTCDate()) -
      14 * 3600000 -
      6 * 86400000;
    await enrollment(row.id, null, new Date(boundary - 1));
    await enrollment(row.id, null, new Date(boundary + 1));
    const data = analyticsSchema.parse(
      (await call(owner, 'get', analytics(org.id, '?range=7')).expect(200)).body,
    );
    expect(data.startsAt).toBe(new Date(boundary).toISOString());
    expect(data.metrics.registrations).toBe(1);
    expect(data.timeline).toHaveLength(7);
    expect(data.timeline[0]!.registrations).toBe(1);
    expect(data.timeline.slice(1).every((day) => day.registrations === 0)).toBe(true);
    expect(data.metrics.capacityUtilization).toBeNull();
    await db.event.createMany({
      data: Array.from({ length: 26 }, (_, index) => ({
        organizationId: org.id,
        title: 'Paging fixture ' + index,
        slug: 'paging-' + randomUUID(),
      })),
    });
    const first = (await call(owner, 'get', analytics(org.id)).expect(200)).body;
    const second = (await call(owner, 'get', analytics(org.id, '?page=2')).expect(200)).body;
    expect(first.total).toBe(27);
    expect(first.comparisons).toHaveLength(25);
    expect(second.comparisons).toHaveLength(2);
    expect(
      new Set([...first.comparisons, ...second.comparisons].map((item: { id: string }) => item.id))
        .size,
    ).toBe(27);
    expect(second.metrics).toEqual(first.metrics);
    await call(owner, 'get', analytics(org.id, '?range=500')).expect(400);
    await call(owner, 'get', analytics(org.id, '?page=0')).expect(400);
    await call(owner, 'get', analytics(org.id, '?eventId=invalid')).expect(400);
  });

  it('aggregates valid event capacities beyond a 32-bit total without overflow or truncation', async () => {
    const org = await organization();
    await db.event.createMany({
      data: Array.from({ length: 2200 }, (_, index) => ({
        organizationId: org.id,
        title: 'Capacity boundary fixture ' + index,
        slug: 'capacity-' + randomUUID(),
        capacity: 1000000,
      })),
    });
    const data = analyticsSchema.parse(
      (await call(owner, 'get', analytics(org.id)).expect(200)).body,
    );
    expect(data.metrics).toMatchObject({
      capacity: 2200000000,
      occupiedCapacity: 0,
      capacityUtilization: 0,
      events: 2200,
      draftEvents: 2200,
      registrations: 0,
    });
    expect(data.comparisons).toHaveLength(25);
  });

  it('captures reminder audiences after a concurrent registration releases its event lock', async () => {
    await stop();
    const org = await organization(),
      row = await event(org.id, null, true);
    const { EmailService } = compiled(
      '../dist/auth/email.service.js',
    ) as typeof import('../dist/auth/email.service.js');
    const service = new EmailService(
      db,
      new ConfigService(validateEnvironment(process.env)) as never,
      { warn: () => {} } as never,
      {} as never,
    );
    let release!: () => void, locked!: () => void;
    const ready = new Promise<void>((done) => {
      locked = done;
    });
    const held = db.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT "id" FROM "Event" WHERE "id"=${row.id}::uuid FOR UPDATE`;
      const gate = new Promise<void>((done) => {
        release = done;
      });
      locked();
      await gate;
      await tx.registration.create({
        data: {
          eventId: row.id,
          attendeeEmail: 'concurrent-' + run + '@example.test',
          attendeeName: 'Concurrent fixture',
        },
      });
      const [clock] = await tx.$queryRaw<Array<{ now: Date }>>`SELECT clock_timestamp() AS "now"`;
      return clock!.now;
    });
    await ready;
    try {
      const discovery = (service as unknown as { reminders(): Promise<void> }).reminders();
      await new Promise((done) => setTimeout(done, 50));
      release();
      const [insertedAt] = await Promise.all([held, discovery]);
      const campaign = await db.emailCampaign.findFirstOrThrow({
        where: { eventId: row.id, kind: 'EVENT_REMINDER' },
      });
      expect(campaign.createdAt.getTime()).toBeGreaterThanOrEqual(insertedAt.getTime());
      expect(
        await db.registration.count({
          where: { eventId: row.id, createdAt: { lte: campaign.createdAt } },
        }),
      ).toBe(1);
    } finally {
      release();
      await held;
      await service.onModuleDestroy();
    }
  });
});

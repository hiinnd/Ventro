import { createRequire } from 'node:module';
import { randomUUID } from 'node:crypto';
import { fork, execFileSync, type ChildProcess } from 'node:child_process';
import { resolve } from 'node:path';
import { mkdir, writeFile } from 'node:fs/promises';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Client } from 'pg';
import { config } from 'dotenv';
import { ConfigService } from '@nestjs/config';
import { hash, argon2id } from 'argon2';
import { Queue } from 'bullmq';
import request from 'supertest';
const compiled = createRequire(import.meta.url);
const { PrismaService } = compiled(
  '../dist/database/prisma.service.js',
) as typeof import('../dist/database/prisma.service.js');
const { validateEnvironment } = compiled(
  '../dist/config/environment.js',
) as typeof import('../dist/config/environment.js');
type Actor = { id: string; email: string; cookie: string };
let admin: Client,
  db: InstanceType<typeof PrismaService>,
  passwordHash: string,
  organizationId: string,
  otherOrganizationId: string;
let owner: Actor, manager: Actor, staff: Actor, attendee: Actor, foreign: Actor;
const servers: Array<{ child: ChildProcess; url: string }> = [];
const run = randomUUID().replaceAll('-', ''),
  database = 'ventro_org_it_' + run,
  origin = 'http://127.0.0.1:3000',
  password = 'Certificate lifecycle ' + run;
let sequence = 0,
  created = false;
function call(
  actor: Actor | undefined,
  method: 'get' | 'post' | 'patch',
  path: string,
  body?: object,
  replica = 0,
) {
  const operation = request(servers[replica]!.url)
    [method]('/api/v1/' + path)
    .set('Origin', origin)
    .set('X-Ventro-CSRF', '1');
  if (actor) operation.set('Cookie', actor.cookie);
  if (method !== 'get') operation.send(body ?? {});
  return operation;
}
async function person(locale = 'en', verified = true) {
  const user = await db.user.create({
    data: {
      name: locale === 'ar' ? 'أحمد عمّان VENTRO 2026' : 'Certificate participant',
      locale,
      email: 'certificate-' + run + '-' + ++sequence + '@example.test',
      passwordHash,
      emailVerifiedAt: verified ? new Date() : null,
    },
  });
  const login = await call(undefined, 'post', 'auth/login', { email: user.email, password }).expect(
    200,
  );
  return {
    id: user.id,
    email: user.email,
    cookie: (login.headers['set-cookie'] as unknown as string[])[0]!.split(';')[0]!,
  };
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
    const timer = setTimeout(() => reject(Error('Owned certificate API startup timeout')), 60000);
    child.once('message', (value: { port?: number }) => {
      clearTimeout(timer);
      if (typeof value?.port === 'number') done('http://127.0.0.1:' + value.port);
      else reject(Error('Invalid owned API readiness'));
    });
    child.once('exit', () => {
      clearTimeout(timer);
      reject(Error('Owned certificate API exited'));
    });
  });
}
async function event(visibility: 'PUBLIC' | 'PRIVATE' = 'PUBLIC', org = organizationId) {
  return db.event.create({
    data: {
      approvalStatus: 'APPROVED', // Previously reviewed isolated fixture; normal API creations remain unapproved.

      organizationId: org,
      title: 'Certificate event ' + ++sequence,
      slug: 'certificate-' + randomUUID(),
      visibility,
      status: 'PUBLISHED',
      startsAt: new Date(Date.now() + 86400000),
      endsAt: new Date(Date.now() + 90000000),
      registrationForm: { create: { status: 'PUBLISHED' } },
    },
  });
}
async function book(
  actor: Actor,
  row: { id: string; slug: string },
  attend = true,
  sessionId?: string,
) {
  const registration = await call(actor, 'post', 'events/' + row.slug + '/registrations', {
    registrationType: 'ACCOUNT',
    answers: {},
  }).expect(201);
  const ticket = await db.ticket.findUniqueOrThrow({
    where: { registrationId: registration.body.id },
  });
  if (attend)
    await call(
      staff,
      'post',
      'organizations/' + organizationId + '/events/' + row.id + '/check-in/scan',
      { credential: ticket.credential, ...(sessionId ? { sessionId } : {}) },
    ).expect(200);
  return { registrationId: registration.body.id as string, ticket };
}
async function finish(eventId: string) {
  await db.event.update({
    where: { id: eventId },
    data: { startsAt: new Date(Date.now() - 7200000), endsAt: new Date(Date.now() - 3600000) },
  });
}
const base = (eventId: string) => 'organizations/' + organizationId + '/events/' + eventId;
async function template(eventId: string, input: object = {}) {
  const response = await call(owner, 'post', base(eventId) + '/certificate-templates', {
    name: 'Attendance certificate',
    learningHours: 4,
    requiresEventCheckIn: true,
    ...input,
  }).expect(201);
  return response.body.id as string;
}
async function issue(eventId: string, templateId: string, actor = owner, replica = 0) {
  return call(
    actor,
    'post',
    base(eventId) + '/certificate-templates/' + templateId + '/issue',
    {},
    replica,
  ).expect(200);
}
async function generated(registrationId: string, templateId: string) {
  const deadline = Date.now() + 20000;
  while (Date.now() < deadline) {
    const row = await db.certificate.findUnique({
      where: { registrationId_templateId: { registrationId, templateId } },
    });
    if (row?.status === 'GENERATED') return row;
    if (row?.status === 'FAILED') throw Error('Actual certificate generation failed');
    await new Promise((done) => setTimeout(done, 100));
  }
  throw Error('Actual certificate generation timeout');
}
async function email(address: string, id: string) {
  const deadline = Date.now() + 15000;
  while (Date.now() < deadline) {
    const inbox = (await fetch(
      'http://127.0.0.1:8025/api/v1/search?query=' + encodeURIComponent('to:' + address),
    ).then((r) => r.json())) as { messages?: Array<{ ID: string }> };
    for (const entry of inbox.messages ?? []) {
      const message = (await fetch('http://127.0.0.1:8025/api/v1/message/' + entry.ID).then((r) =>
        r.json(),
      )) as { Text: string; HTML: string };
      if (message.Text.includes('/certificates/verify/' + id)) return message;
    }
    await new Promise((done) => setTimeout(done, 150));
  }
  throw Error('Actual certificate notification not captured by local Mailpit');
}
describe('certificates and Event Passport with real PostgreSQL, Redis, PDFs and local SMTP', () => {
  beforeAll(async () => {
    config({ path: resolve('../../.env'), quiet: true });
    const url = new URL(process.env.DATABASE_URL!);
    if (
      process.env.NODE_ENV === 'production' ||
      !['localhost', '127.0.0.1'].includes(url.hostname) ||
      !/^ventro_org_it_[a-f0-9]{32}$/.test(database)
    )
      throw Error('Only an owned local certificate database is allowed');
    admin = new Client({ connectionString: url.href });
    await admin.connect();
    await admin.query('CREATE DATABASE "' + database + '"');
    created = true;
    url.pathname = '/' + database;
    Object.assign(process.env, {
      DATABASE_URL: url.href,
      NODE_ENV: 'test',
      AUTH_APP_URL: origin,
      WEB_ORIGINS: origin,
      AUTH_RATE_NAMESPACE: 'certificate-it-' + run,
      LOG_LEVEL: 'silent',
      SMTP_HOST: '127.0.0.1',
      SMTP_PORT: '1025',
      SMTP_USER: '',
      SMTP_PASSWORD: '',
      SMTP_SECURE: 'false',
      SMTP_REQUIRE_TLS: 'false',
      SMTP_FROM: 'no-reply@ventro.test',
    });
    execFileSync(
      process.execPath,
      [compiled.resolve('prisma/build/index.js'), 'migrate', 'deploy'],
      { env: process.env, timeout: 90000, stdio: 'pipe' },
    );
    db = new PrismaService(new ConfigService(validateEnvironment(process.env)));
    passwordHash = await hash(password, { type: argon2id });
    await start();
    await start();
    owner = await person();
    manager = await person();
    staff = await person();
    attendee = await person();
    foreign = await person();
    organizationId = (
      await db.organization.create({
        data: {
          approvalStatus: 'APPROVED', // Previously reviewed isolated fixture; normal API creations remain unapproved.

          name: 'Certificate organizer',
          slug: 'cert-' + run,
          members: {
            create: [
              { userId: owner.id, role: 'OWNER' },
              { userId: manager.id, role: 'EVENT_MANAGER' },
              { userId: staff.id, role: 'CHECK_IN_STAFF' },
            ],
          },
        },
      })
    ).id;
    otherOrganizationId = (
      await db.organization.create({
        data: {
          approvalStatus: 'APPROVED', // Previously reviewed isolated fixture; normal API creations remain unapproved.

          name: 'Other certificate tenant',
          slug: 'other-cert-' + run,
          members: { create: { userId: foreign.id, role: 'OWNER' } },
        },
      })
    ).id;
    await mkdir(resolve('../../.local/phase7/pdf-qa'), { recursive: true });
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

  for (const locale of ['en', 'ar'])
    it(
      'completes real registration, staff attendance, PDF, email, private download and revocation: ' +
        locale,
      async () => {
        const personWithCertificate = await person(locale),
          stranger = await person();
        const row = await event();
        if (locale === 'ar')
          await db.event.update({
            where: { id: row.id },
            data: { title: 'ورشة التصميم VENTRO 2026' },
          });
        const registration = await book(personWithCertificate, row);
        await book(stranger, row, false);
        await finish(row.id);
        const id = await template(row.id, {
          body:
            locale === 'ar'
              ? 'أكمل المشارك التدريب العملي وشارك في أنشطة التعلم.'
              : 'Completed the practical workshop and learning activities.',
        });
        const submissions = await Promise.all([
          issue(row.id, id, owner),
          issue(row.id, id, manager, 1),
        ]);
        expect(submissions.reduce((count, item) => count + item.body.queued, 0)).toBe(1);
        const certificate = await generated(registration.registrationId, id);
        expect(await db.certificate.count({ where: { eventId: row.id } })).toBe(1);
        expect(certificate.verificationId).not.toBe(certificate.id);
        const pdf = await call(
          personWithCertificate,
          'get',
          'certificates/' + certificate.id + '/download',
        )
          .expect(200)
          .expect('Content-Type', /application\/pdf/);
        expect(Buffer.from(pdf.body).subarray(0, 5).toString()).toBe('%PDF-');
        await writeFile(
          resolve('../../.local/phase7/pdf-qa/' + locale + '-certificate.pdf'),
          Buffer.from(pdf.body),
        );
        for (const actor of [stranger, owner, foreign])
          await call(actor, 'get', 'certificates/' + certificate.id + '/download').expect(404);
        await call(undefined, 'get', 'certificates/' + certificate.id + '/download').expect(401);
        await call(undefined, 'get', 'certificates/verify/' + certificate.verificationId)
          .expect(200)
          .expect((r) => expect(r.body.valid).toBe(true));
        const delivered = await email(personWithCertificate.email, certificate.verificationId);
        expect(delivered.HTML).toContain(locale === 'ar' ? 'dir="rtl"' : 'dir="ltr"');
        expect(await db.emailOutbox.count({ where: { certificateId: certificate.id } })).toBe(1);
        await call(
          foreign,
          'post',
          'organizations/' + organizationId + '/certificates/' + certificate.id + '/revoke',
          { reason: 'Foreign request' },
        ).expect(403);
        await call(
          staff,
          'post',
          'organizations/' + organizationId + '/certificates/' + certificate.id + '/revoke',
          { reason: 'Staff request' },
        ).expect(403);
        await call(
          owner,
          'post',
          'organizations/' + organizationId + '/certificates/' + certificate.id + '/revoke',
          { reason: 'Correcting an award' },
        ).expect(200);
        await call(
          personWithCertificate,
          'get',
          'certificates/' + certificate.id + '/download',
        ).expect(404);
        await call(undefined, 'get', 'certificates/verify/' + certificate.verificationId)
          .expect(200)
          .expect((r) => expect(r.body.valid).toBe(false));
        const history = await call(personWithCertificate, 'get', 'certificates/me').expect(200);
        expect(
          history.body.items.find((item: { id: string }) => item.id === certificate.id),
        ).toMatchObject({ status: 'REVOKED', valid: false });
        expect((await issue(row.id, id)).body.queued).toBe(0);
        expect(
          (await db.certificate.findUniqueOrThrow({ where: { id: certificate.id } })).status,
        ).toBe('REVOKED');
        expect(
          await db.auditLog.count({ where: { action: 'CERTIFICATE_REVOKED', organizationId } }),
        ).toBeGreaterThan(0);
      },
    );

  it('notifies an attended guest without granting private certificate ownership by matching email alone', async () => {
    const account = await person('ar'),
      row = await event();
    const registration = await call(undefined, 'post', 'events/' + row.slug + '/registrations', {
      registrationType: 'GUEST',
      guestName: 'مشاركة ضيفة',
      guestEmail: account.email,
      locale: 'ar',
      answers: {},
    }).expect(201);
    const ticket = await db.ticket.findUniqueOrThrow({
      where: { registrationId: registration.body.id },
    });
    await call(staff, 'post', base(row.id) + '/check-in/scan', {
      credential: ticket.credential,
    }).expect(200);
    await finish(row.id);
    const id = await template(row.id);
    expect((await issue(row.id, id)).body.queued).toBe(1);
    const certificate = await generated(registration.body.id, id),
      delivered = await email(account.email, certificate.verificationId);
    expect(delivered.HTML).toContain('dir="rtl"');
    await call(undefined, 'get', 'certificates/verify/' + certificate.verificationId)
      .expect(200)
      .expect((r) => expect(r.body.valid).toBe(true));
    await call(account, 'get', 'certificates/' + certificate.id + '/download').expect(404);
    expect((await call(account, 'get', 'certificates/me').expect(200)).body.items).toHaveLength(0);
    expect(
      (await call(account, 'get', 'certificates/me/passport').expect(200)).body
        .completedEventsCount,
    ).toBe(0);
  });

  it('rejects forged achievements, missing attendance, malformed rules and unauthorized managers', async () => {
    const row = await event(),
      booking = await book(attendee, row, false);
    const id = await template(row.id, { requiresEventCheckIn: false });
    await finish(row.id);
    expect((await issue(row.id, id)).body.queued).toBe(0);
    for (const input of [
      { name: ' ' },
      { name: 'Invalid', learningHours: -1 },
      { name: 'Invalid', learningHours: '4' },
      { name: 'Invalid', requiredSessionIds: [randomUUID(), randomUUID()] },
    ]) {
      const response = await call(owner, 'post', base(row.id) + '/certificate-templates', input);
      expect([400, 409]).toContain(response.status);
    }
    for (const actor of [attendee, staff, foreign])
      await call(actor, 'post', base(row.id) + '/certificate-templates', { name: 'Forged' }).expect(
        403,
      );
    const unverified = await person('en', false);
    await call(unverified, 'post', base(row.id) + '/certificate-templates', {
      name: 'Unverified',
    }).expect(403);
    const settings = (await call(attendee, 'get', 'certificates/me/passport').expect(200)).body
      .settings;
    for (const injection of [
      { learningHours: 1000 },
      { certificates: [{ id: randomUUID() }] },
      { userId: owner.id },
      { completedEvents: [{ title: 'Forged achievement' }] },
    ])
      await call(attendee, 'patch', 'certificates/me/passport', {
        ...settings,
        ...injection,
      }).expect(400);
    await call(attendee, 'post', base(row.id) + '/certificate-templates/' + id + '/issue', {
      status: 'GENERATED',
      learningHours: 1000,
    }).expect(403);
    expect(await db.certificate.count({ where: { registrationId: booking.registrationId } })).toBe(
      0,
    );
    const passport = await call(attendee, 'get', 'certificates/me/passport').expect(200);
    expect(passport.body.completedEventsCount).toBe(0);
    expect(passport.body.learningHours).toBe(0);
    expect(passport.body.settings).toEqual(settings);
  });

  it('requires every same-event session and keeps invalid, revoked, inactive and unfinished sources ineligible', async () => {
    const row = await event(),
      actor = await person();
    const session = await db.eventSession.create({
      data: {
        eventId: row.id,
        title: 'Required workshop',
        startsAt: new Date(Date.now() + 86400000),
        endsAt: new Date(Date.now() + 87000000),
      },
    });
    const booking = await book(actor, row),
      id = await template(row.id, { requiredSessionIds: [session.id] });
    const duplicate = await call(owner, 'post', base(row.id) + '/certificate-templates', {
      name: 'Duplicate sessions',
      requiredSessionIds: [session.id, session.id],
    });
    expect(duplicate.status).toBe(400);
    expect((await issue(row.id, id)).body.queued).toBe(0);
    await finish(row.id);
    expect((await issue(row.id, id)).body.queued).toBe(0);
    await call(staff, 'post', base(row.id) + '/check-in/scan', {
      credential: booking.ticket.credential,
      sessionId: session.id,
    }).expect(200);
    for (const state of ['UNPUBLISHED', 'CANCELLED'] as const) {
      await db.event.update({ where: { id: row.id }, data: { status: state } });
      expect((await issue(row.id, id)).body.queued).toBe(0);
    }
    await db.event.update({ where: { id: row.id }, data: { status: 'PUBLISHED' } });
    await db.ticket.update({ where: { id: booking.ticket.id }, data: { revokedAt: new Date() } });
    expect((await issue(row.id, id)).body.queued).toBe(0);
    await db.ticket.update({ where: { id: booking.ticket.id }, data: { revokedAt: null } });
    await db.user.update({ where: { id: actor.id }, data: { status: 'DISABLED' } });
    expect((await issue(row.id, id)).body.queued).toBe(0);
    await db.user.update({ where: { id: actor.id }, data: { status: 'ACTIVE' } });
    await db.registration.update({
      where: { id: booking.registrationId },
      data: { status: 'CANCELLED' },
    });
    expect((await issue(row.id, id)).body.queued).toBe(0);
    await db.registration.update({
      where: { id: booking.registrationId },
      data: { status: 'CONFIRMED' },
    });
    await db.certificateTemplate.update({
      where: { id },
      data: { requiredSessionIds: { invalid: true } },
    });
    expect((await issue(row.id, id)).body.queued).toBe(0);
    await db.certificateTemplate.update({
      where: { id },
      data: { requiredSessionIds: [session.id] },
    });
    expect((await issue(row.id, id)).body.queued).toBe(1);
    const certificate = await generated(booking.registrationId, id);
    await db.ticket.update({ where: { id: booking.ticket.id }, data: { revokedAt: new Date() } });
    await call(undefined, 'get', 'certificates/verify/' + certificate.verificationId)
      .expect(200)
      .expect((r) => expect(r.body.valid).toBe(false));
    await call(actor, 'get', 'certificates/' + certificate.id + '/download').expect(404);
    const passport = await call(actor, 'get', 'certificates/me/passport').expect(200);
    expect(passport.body.certificates).toHaveLength(0);
    expect(passport.body.completedEventsCount).toBe(0);
  });

  it('supports session-only proof, independent sharing flags and existing certificate-based learning credits without leaking private events', async () => {
    const actor = await person();
    let privateId = '';
    for (const visibility of ['PUBLIC', 'PRIVATE'] as const) {
      const row = await event(),
        session = await db.eventSession.create({
          data: {
            eventId: row.id,
            title: 'Verified session',
            startsAt: new Date(Date.now() + 86400000),
            endsAt: new Date(Date.now() + 87000000),
          },
        });
      const booking = await book(actor, row, true, session.id);
      // Public enrollment intentionally rejects private events. Restrict the
      // already-booked event to test subsequent Passport disclosure controls.
      await db.event.update({ where: { id: row.id }, data: { visibility } });
      await finish(row.id);
      const first = await template(row.id, {
        requiresEventCheckIn: false,
        requiredSessionIds: [session.id],
        learningHours: visibility === 'PUBLIC' ? 4 : 5,
      });
      expect((await issue(row.id, first)).body.queued).toBe(1);
      const certificate = await generated(booking.registrationId, first);
      if (visibility === 'PRIVATE') privateId = certificate.id;
      else {
        const second = await template(row.id, {
          name: 'Second award for same event',
          requiresEventCheckIn: false,
          learningHours: 3,
        });
        await issue(row.id, second);
        await generated(booking.registrationId, second);
      }
    }
    const own = await call(actor, 'get', 'certificates/me/passport').expect(200);
    expect(own.body.learningHours).toBe(12);
    expect(own.body.completedEventsCount).toBe(2);
    expect(own.body.certificates).toHaveLength(3);
    await call(undefined, 'get', 'passports/' + own.body.slug).expect(404);
    const hidden = {
      profileVisible: true,
      eventsVisible: false,
      certificatesVisible: false,
      attendanceVisible: false,
      learningHoursVisible: false,
    };
    await call(actor, 'patch', 'certificates/me/passport', hidden).expect(200);
    const empty = await call(undefined, 'get', 'passports/' + own.body.slug).expect(200);
    expect(empty.body).toMatchObject({
      certificates: [],
      completedEvents: [],
      attendance: [],
      learningHours: null,
    });
    expect(empty.body).not.toHaveProperty('settings');
    for (const key of [
      'eventsVisible',
      'certificatesVisible',
      'attendanceVisible',
      'learningHoursVisible',
    ]) {
      await call(actor, 'patch', 'certificates/me/passport', { ...hidden, [key]: true }).expect(
        200,
      );
      const shared = await call(undefined, 'get', 'passports/' + own.body.slug).expect(200);
      expect(JSON.stringify(shared.body)).not.toContain(privateId);
      expect(JSON.stringify(shared.body)).not.toContain(actor.email);
      expect(shared.body.certificates).toHaveLength(key === 'certificatesVisible' ? 2 : 0);
      expect(shared.body.completedEvents).toHaveLength(key === 'eventsVisible' ? 1 : 0);
      expect(shared.body.attendance).toHaveLength(key === 'attendanceVisible' ? 1 : 0);
      expect(shared.body.learningHours).toBe(key === 'learningHoursVisible' ? 7 : null);
    }
    await call(actor, 'patch', 'certificates/me/passport', {
      ...hidden,
      profileVisible: false,
    }).expect(200);
    await call(undefined, 'get', 'passports/' + own.body.slug).expect(404);
    await call(actor, 'patch', 'certificates/me/passport', {
      ...hidden,
      profileVisible: true,
    }).expect(200);
    await db.user.update({ where: { id: actor.id }, data: { status: 'DISABLED' } });
    await call(undefined, 'get', 'passports/' + own.body.slug).expect(404);
  });

  for (const locale of ['en', 'ar'])
    it(
      'generates the complete existing PDF template with long mixed-direction content: ' + locale,
      async () => {
        const actor = await person(locale),
          row = await event();
        await db.user.update({
          where: { id: actor.id },
          data: {
            name:
              locale === 'ar'
                ? 'أحمد عبد الرحمن عمّان VENTRO 2026'
                : 'Alexandria Catherine Montgomery',
          },
        });
        const booking = await book(actor, row);
        await finish(row.id);
        const body = (
          locale === 'ar'
            ? 'تعلم وتطبيق عملي (VENTRO 2026) ومشاركة موثقة في ورشة التصميم. '
            : 'Verified participation in the VENTRO 2026 workshop and practical learning activities. '
        )
          .repeat(26)
          .slice(0, 2000);
        const id = await template(row.id, { body });
        await issue(row.id, id);
        const certificate = await generated(booking.registrationId, id);
        const pdf = await call(actor, 'get', 'certificates/' + certificate.id + '/download').expect(
          200,
        );
        await writeFile(
          resolve('../../.local/phase7/pdf-qa/' + locale + '-long-certificate.pdf'),
          Buffer.from(pdf.body),
        );
        expect(Buffer.from(pdf.body).length).toBeGreaterThan(1000);
      },
    );

  it('bulk-queues more than a page of eligible records idempotently and scopes certificate cursors to the owner and tenant', async () => {
    const row = await event();
    await finish(row.id);
    const id = await template(row.id);
    const jobs = new Queue('certificate-generation-' + process.env.AUTH_RATE_NAMESPACE, {
      connection: {
        host: '127.0.0.1',
        port: Number(new URL(process.env.REDIS_URL!).port),
        password: decodeURIComponent(new URL(process.env.REDIS_URL!).password),
      },
    });
    await jobs.pause();
    try {
      for (let offset = 0; offset < 30; offset++) {
        const registration = await db.registration.create({
          data: {
            eventId: row.id,
            userId: offset === 0 ? attendee.id : null,
            attendeeEmail: 'bulk-' + run + '-' + offset + '@example.test',
            attendeeName: 'Bulk attendee ' + offset,
            ticket: {
              create: {
                credential: randomUUID(),
                tokenHash: randomUUID().replaceAll('-', '') + randomUUID().replaceAll('-', ''),
              },
            },
          },
          include: { ticket: true },
        });
        await db.checkIn.create({
          data: { eventId: row.id, ticketId: registration.ticket!.id, checkedInById: staff.id },
        });
      }
      expect((await issue(row.id, id)).body.queued).toBe(30);
      expect((await issue(row.id, id)).body.queued).toBe(0);
      const failed = await db.certificate.findFirstOrThrow({
        where: { eventId: row.id, registration: { userId: attendee.id } },
      });
      await db.certificate.update({
        where: { id: failed.id },
        data: { status: 'FAILED', generationAttempts: 3 },
      });
      expect((await issue(row.id, id)).body.queued).toBe(1);
      expect(await db.certificate.findUniqueOrThrow({ where: { id: failed.id } })).toMatchObject({
        verificationId: failed.verificationId,
        status: 'PENDING',
        generationAttempts: 0,
      });
      await call(
        owner,
        'post',
        'organizations/' + organizationId + '/certificates/' + failed.id + '/revoke',
        { reason: 'Retiring an unissued award' },
      ).expect(200);
      expect((await issue(row.id, id)).body.queued).toBe(0);
      const unissued = await call(
        undefined,
        'get',
        'certificates/verify/' + failed.verificationId,
      ).expect(200);
      expect(unissued.body).toMatchObject({
        valid: false,
        recipientName: '',
        eventTitle: '',
        organizationName: '',
        issuedAt: null,
      });
      const first = await call(owner, 'get', base(row.id) + '/certificates?limit=7').expect(200);
      expect(first.body.items).toHaveLength(7);
      expect(first.body.nextCursor).toBeTruthy();
      const second = await call(
        owner,
        'get',
        base(row.id) + '/certificates?limit=7&cursor=' + first.body.nextCursor,
      ).expect(200);
      expect(
        new Set([...first.body.items, ...second.body.items].map((item: { id: string }) => item.id))
          .size,
      ).toBe(14);
      expect(
        (
          await call(
            attendee,
            'get',
            'certificates/me?cursor=' +
              first.body.items.find(
                (item: { recipientName: string }) => item.recipientName !== 'Bulk attendee 0',
              ).id,
          ).expect(200)
        ).body.items,
      ).toHaveLength(0);
      await call(foreign, 'get', base(row.id) + '/certificates').expect(403);
      await call(
        owner,
        'get',
        'organizations/' + otherOrganizationId + '/events/' + row.id + '/certificates',
      ).expect(403);
      await call(owner, 'get', base(row.id) + '/certificates?limit=101').expect(400);
      await call(owner, 'get', base(row.id) + '/certificates?cursor=not-a-uuid').expect(400);
    } finally {
      // Only this test's unprocessed fixture intents are retired before resuming.
      await db.certificate.updateMany({
        where: { eventId: row.id, status: 'PENDING' },
        data: {
          status: 'REVOKED',
          revokedAt: new Date(),
          revocationReason: 'Test fixture cleanup',
        },
      });
      await jobs.resume();
      await jobs.close();
    }
  });
});

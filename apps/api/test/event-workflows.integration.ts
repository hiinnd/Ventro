import { createRequire } from 'node:module';
import { randomUUID } from 'node:crypto';
import { execFileSync, fork, type ChildProcess } from 'node:child_process';
import { resolve } from 'node:path';
import 'reflect-metadata';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ConfigService } from '@nestjs/config';
import { Client } from 'pg';
import { config } from 'dotenv';
import request from 'supertest';
import { argon2id, hash } from 'argon2';
import sharp from 'sharp';

const compiled = createRequire(import.meta.url);
const { PrismaService } = compiled(
  '../dist/database/prisma.service.js',
) as typeof import('../dist/database/prisma.service.js');
const { validateEnvironment } = compiled(
  '../dist/config/environment.js',
) as typeof import('../dist/config/environment.js');
const run = randomUUID().replaceAll('-', '');
const databaseName = 'ventro_org_it_' + run;
const origin = 'http://127.0.0.1:3000';
const password = 'Event workflow test password ' + run;
type Actor = { id: string; email: string; cookie: string };
let administrative: Client;
let db: InstanceType<typeof PrismaService>;
let api: ChildProcess | undefined;
let baseUrl = '';
let startupError = '';
let owner: Actor;
let reviewer: Actor;
let organizationId = '';
let sequence = 0;

function call(
  actor: Actor | undefined,
  method: 'get' | 'post' | 'patch',
  path: string,
  body?: object,
) {
  const requestToApi = request(baseUrl)
    [method]('/api/v1/' + path)
    .set('Origin', origin)
    .set('X-Ventro-CSRF', '1');
  if (actor) requestToApi.set('Cookie', actor.cookie);
  if (method !== 'get') requestToApi.send(body ?? {});
  return requestToApi;
}
async function approveCurrentEvent(id: string) {
  let row = await db.event.findUniqueOrThrow({ where: { id } });
  if (row.approvalStatus !== 'PENDING') {
    await call(
      owner,
      'post',
      'organizations/' + organizationId + '/events/' + id + '/publish',
    ).expect(200);
    row = await db.event.findUniqueOrThrow({ where: { id } });
  }
  await call(reviewer, 'patch', 'platform/events/' + id + '/approval', {
    decision: 'APPROVE',
    version: row.approvalVersion,
    confirmed: true,
    reason: 'Isolated workflow event details reviewed',
  }).expect(200);
}
async function person(locale = 'en') {
  const email = 'registration-' + run + '-' + ++sequence + '@example.test';
  const passwordHash = await hash(password, {
    type: argon2id,
    memoryCost: 65536,
    timeCost: 2,
    parallelism: 1,
  });
  const user = await db.user.create({
    data: {
      email,
      name: 'Registration test participant',
      passwordHash,
      locale,
      emailVerifiedAt: new Date(),
    },
  });
  const result = await call(undefined, 'post', 'auth/login', { email, password }).expect(200);
  return {
    id: user.id,
    email,
    cookie: (result.headers['set-cookie'] as unknown as string[])[0]!.split(';')[0]!,
  };
}
async function waitFor<T>(operation: () => Promise<T | undefined>, timeout = 25000): Promise<T> {
  const end = Date.now() + timeout;
  do {
    const value = await operation();
    if (value !== undefined) return value;
    await new Promise((resolve) => setTimeout(resolve, 250));
  } while (Date.now() < end);
  throw new Error('Timed out waiting for registration email delivery');
}
async function eventEmail(email: string, subject = 'Your VENTRO registration is confirmed') {
  return waitFor(async () => {
    const response = await fetch(
      'http://127.0.0.1:8025/api/v1/search?query=' + encodeURIComponent('to:' + email),
    );
    const result = (await response.json()) as { messages?: { ID: string; Subject: string }[] };
    const summary = result.messages?.find((message) => message.Subject === subject);
    if (!summary) return undefined;
    return (await (await fetch('http://127.0.0.1:8025/api/v1/message/' + summary.ID)).json()) as {
      Text: string;
      HTML: string;
      Inline?: unknown[];
    };
  });
}
async function event(capacity: number | null, deadline?: Date) {
  const row = await db.event.create({
    data: {
      approvalStatus: 'APPROVED', // Previously reviewed isolated fixture; normal API creations remain unapproved.

      organizationId,
      categoryId: (
        await db.eventCategory.upsert({
          where: { organizationId_name: { organizationId, name: 'Workflow' } },
          create: { organizationId, name: 'Workflow' },
          update: {},
        })
      ).id,
      title: 'Registration event ' + ++sequence,
      description: 'A complete public event',
      slug: 'registration-' + run + '-' + sequence,
      status: 'PUBLISHED',
      visibility: 'PUBLIC',
      venue: 'Amman',
      startsAt: new Date(Date.now() + 86_400_000),
      endsAt: new Date(Date.now() + 172_800_000),
      capacity,
      registrationDeadline: deadline,
    },
  });
  const form = await db.registrationForm.create({ data: { eventId: row.id, status: 'PUBLISHED' } });
  await db.formField.createMany({
    data: [
      {
        registrationFormId: form.id,
        key: 'email',
        type: 'EMAIL',
        label: 'Email',
        required: true,
        position: 0,
      },
      {
        registrationFormId: form.id,
        key: 'consent',
        type: 'CONSENT',
        label: 'Consent',
        required: true,
        position: 1,
      },
    ],
  });
  return row;
}
const answers = { email: 'participant@example.test', consent: true };

describe('Phase 4 event and registration workflows with real isolated services', () => {
  beforeAll(async () => {
    config({ path: resolve('../../.env'), quiet: true });
    const url = new URL(process.env.DATABASE_URL!);
    if (!['localhost', '127.0.0.1'].includes(url.hostname))
      throw new Error('Local database required');
    administrative = new Client({ connectionString: url.href });
    await administrative.connect();
    await administrative.query('CREATE DATABASE "' + databaseName + '"');
    url.pathname = '/' + databaseName;
    Object.assign(process.env, {
      NODE_ENV: 'test',
      AI_PROVIDER: 'disabled',
      DATABASE_URL: url.href,
      AUTH_APP_URL: origin,
      WEB_ORIGINS: origin,
      AUTH_RATE_NAMESPACE: 'registration-it-' + run,
      LOG_LEVEL: 'silent',
      SMTP_HOST: '127.0.0.1',
      SMTP_PORT: '1025',
      SMTP_SECURE: 'false',
      SMTP_REQUIRE_TLS: 'false',
      SMTP_USER: '',
      SMTP_PASSWORD: '',
      SMTP_FROM: 'no-reply@ventro.test',
    });
    execFileSync(
      process.execPath,
      [compiled.resolve('prisma/build/index.js'), 'migrate', 'deploy'],
      { env: process.env, timeout: 60_000, stdio: 'pipe' },
    );
    db = new PrismaService(new ConfigService(validateEnvironment(process.env)) as never);
    api = fork(resolve('test/integration-server.mjs'), [], {
      env: process.env,
      execArgv: [],
      silent: true,
    });
    api.stdout?.resume();
    api.stderr?.on('data', (value) => {
      startupError += String(value);
    });
    baseUrl = await new Promise((ready, reject) => {
      const timeout = setTimeout(
        () => reject(new Error('API startup timeout: ' + startupError)),
        45_000,
      );
      api!.once('message', (message: unknown) => {
        clearTimeout(timeout);
        if (
          message &&
          typeof message === 'object' &&
          'port' in message &&
          typeof message.port === 'number'
        )
          ready('http://127.0.0.1:' + message.port);
        else reject(new Error('Invalid API readiness'));
      });
      api!.once('exit', (code) => reject(new Error('API exited: ' + code + ' ' + startupError)));
    });
    owner = await person();
    reviewer = await person();
    await db.user.update({ where: { id: reviewer.id }, data: { platformRole: 'PLATFORM_ADMIN' } });
    const org = await db.organization.create({
      data: {
        approvalStatus: 'APPROVED', // Previously reviewed isolated fixture; normal API creations remain unapproved.

        name: 'Registration fixture',
        slug: 'registration-fixture-' + run,
        members: { create: { userId: owner.id, role: 'OWNER' } },
      },
    });
    organizationId = org.id;
  }, 120_000);
  afterAll(async () => {
    if (api?.exitCode === null) {
      await new Promise<void>((done) => {
        const child = api!;
        const timeout = setTimeout(() => child.kill(), 15000);
        child.once('exit', () => {
          clearTimeout(timeout);
          done();
        });
        if (child.connected) child.send('stop');
        else child.kill();
      });
    }
    await db?.onModuleDestroy();
    await administrative?.query('DROP DATABASE IF EXISTS "' + databaseName + '" WITH (FORCE)');
    await administrative?.end();
  }, 30_000);

  const base = (id: string) => 'organizations/' + organizationId + '/events/' + id;
  const guest = (
    address = 'guest-' + randomUUID() + '@example.test',
    values: Record<string, unknown> = answers,
  ) => ({
    registrationType: 'GUEST',
    guestName: 'Workflow guest',
    guestEmail: address,
    answers: values,
  });
  async function waitingRequest(
    eventId: string,
    mutate: (client: Client) => Promise<unknown>,
    operation: () => PromiseLike<{ status: number }>,
  ) {
    const client = new Client({ connectionString: process.env.DATABASE_URL });
    await client.connect();
    try {
      await client.query('BEGIN');
      await client.query('SELECT "id" FROM "Event" WHERE "id" = $1 FOR UPDATE', [eventId]);
      await mutate(client);
      const outcome = Promise.resolve(operation()).then(
        (response) => ({ response }),
        (error: unknown) => ({ error }),
      );
      let monitoringError: unknown;
      try {
        await waitFor(async () => {
          const { rows } = await administrative.query<{ waiting: boolean }>(
            `SELECT EXISTS(SELECT 1 FROM pg_stat_activity WHERE datname = $1 AND wait_event_type = 'Lock' AND query LIKE '%FROM "Event"%' AND query LIKE '%FOR UPDATE%') AS waiting`,
            [databaseName],
          );
          return rows[0]?.waiting ? true : undefined;
        }, 1000);
      } catch (error) {
        monitoringError = error;
      }
      await client.query('COMMIT');
      const result = await outcome;
      if (monitoringError) throw monitoringError;
      if ('error' in result) throw result.error;
      return result.response;
    } finally {
      await client.end();
    }
  }
  it('round trips draft schedules, rejects malformed data and preserves speaker/session identity', async () => {
    const created = await call(owner, 'post', 'organizations/' + organizationId + '/events').expect(
      201,
    );
    const id = created.body.id;
    const startsAt = new Date(Date.now() + 86400000).toISOString(),
      endsAt = new Date(Date.now() + 90000000).toISOString();
    const saved = await call(owner, 'patch', base(id), {
      title: 'Draft workflow',
      description: 'Complete event',
      category: 'Workflow',
      visibility: 'PUBLIC',
      venue: 'Amman',
      startsAt,
      endsAt,
      speakers: [{ name: 'First speaker' }, { name: 'Second speaker' }],
      sessions: [{ title: 'Opening', startsAt, endsAt, speakerIndex: 1 }],
    }).expect(200);
    const speaker = saved.body.speakers[1];
    const session = saved.body.sessions[0];
    const edited = await call(owner, 'patch', base(id), {
      speakers: saved.body.speakers.map((s: { id: string; name: string }) => ({
        id: s.id,
        name: s.name + ' edited',
      })),
    }).expect(200);
    expect(edited.body.speakers[1].id).toBe(speaker.id);
    expect(edited.body.sessions[0]).toMatchObject({ id: session.id, speakerId: speaker.id });
    for (const body of [
      { description: null },
      { speakers: null },
      { sessions: null },
      { venue: null },
      { speakers: [{ name: ' ' }] },
      { sessions: [{ title: ' ', startsAt, endsAt }] },
      { startsAt: '2026-02-30T00:00:00Z' },
      { startsAt: '2027-01-01T10:00:00' },
      { onlineUrl: 'https://user:secret@example.test/live' },
    ])
      await call(owner, 'patch', base(id), body).expect(400);
    await call(owner, 'patch', base(id), {
      sessions: [{ id: session.id, title: 'Opening', startsAt, endsAt, speakerIndex: 99 }],
    }).expect(400);
    await call(owner, 'patch', base(id), {
      startsAt: null,
      endsAt: null,
      registrationDeadline: null,
    }).expect(200);
    expect((await db.event.findUniqueOrThrow({ where: { id } })).startsAt).toBeNull();
    await call(owner, 'post', base(id) + '/publish').expect(400);
    await call(owner, 'patch', base(id), { startsAt, endsAt }).expect(200);
    await call(owner, 'post', base(id) + '/publish').expect(200);
    await approveCurrentEvent(id);
    await call(owner, 'patch', base(id), { startsAt: null }).expect(400);
  });
  it('uses safe covers, copies full draft configuration and hides media for archived organizations', async () => {
    const row = await event(5);
    const png = await sharp({
      create: { width: 64, height: 36, channels: 4, background: '#101b35' },
    })
      .png()
      .toBuffer();
    const upload = (data: Buffer, name: string) =>
      request(baseUrl)
        .post('/api/v1/' + base(row.id) + '/cover')
        .set('Cookie', owner.cookie)
        .set('Origin', origin)
        .set('X-Ventro-CSRF', '1')
        .attach('file', data, name);
    await upload(
      Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="2" height="2"></svg>'),
      'cover.svg',
    ).expect(400);
    await upload(png, 'cover.png').expect(201);
    await approveCurrentEvent(row.id);
    await call(undefined, 'get', 'events/' + row.slug + '/cover')
      .expect(200)
      .expect('Content-Type', /image\/png/);
    const copy = await call(owner, 'post', base(row.id) + '/duplicate').expect(200);
    expect(copy.body).toMatchObject({
      status: 'DRAFT',
      capacity: 5,
      startsAt: row.startsAt!.toISOString(),
      endsAt: row.endsAt!.toISOString(),
    });
    expect(copy.body.coverDigest).toMatch(/^[a-f0-9]{64}$/);
    const form = await db.registrationForm.findUniqueOrThrow({
      where: { eventId: copy.body.id },
      include: { fields: true },
    });
    expect(form.status).toBe('DRAFT');
    expect(form.fields.map((f) => f.key).sort()).toEqual(['consent', 'email']);
    expect(await db.registration.count({ where: { eventId: copy.body.id } })).toBe(0);
    await db.organization.update({
      where: { id: organizationId },
      data: { archivedAt: new Date() },
    });
    try {
      await call(undefined, 'get', 'events/' + row.slug + '/cover').expect(404);
    } finally {
      await db.organization.update({ where: { id: organizationId }, data: { archivedAt: null } });
    }
  });
  it('validates typed conditional forms and never persists hidden or unknown answers', async () => {
    const row = await event(10),
      path = base(row.id) + '/registration-form';
    const fields = [
      { key: 'choice', label: 'Choice', type: 'SELECT', required: true, options: ['Yes', 'No'] },
      {
        key: 'detail',
        label: 'Detail',
        type: 'TEXT',
        required: true,
        visibilityRule: { field: 'choice', equals: 'Yes' },
      },
      {
        key: 'nested',
        label: 'Nested',
        type: 'TEXT',
        required: true,
        visibilityRule: { field: 'detail', equals: 'trigger' },
      },
      { key: 'phone', label: 'Phone', type: 'PHONE', required: true },
      { key: 'date', label: 'Date', type: 'DATE', required: true },
      { key: 'number', label: 'Number', type: 'NUMBER', required: true },
      { key: 'consent', label: 'Optional consent', type: 'CONSENT', required: false },
    ];
    for (const invalid of [
      [
        {
          key: 'self',
          label: 'Self',
          type: 'TEXT',
          required: true,
          visibilityRule: { field: 'self', equals: 'yes' },
        },
      ],
      [
        {
          key: 'a',
          label: 'A',
          type: 'TEXT',
          required: true,
          visibilityRule: { field: 'b', equals: 'yes' },
        },
        {
          key: 'b',
          label: 'B',
          type: 'TEXT',
          required: true,
          visibilityRule: { field: 'a', equals: 'yes' },
        },
      ],
      [{ key: 'bad', label: 'Bad', type: 'SELECT', required: true, options: ['Same', ' Same '] }],
      [{ key: 'bad', label: ' ', type: 'TEXT', required: true }],
      [
        {
          key: 'bad',
          label: 'Bad',
          type: 'TEXT',
          required: true,
          visibilityRule: { field: 'other', equals: true, extra: 'unsafe' },
        },
      ],
    ])
      await call(owner, 'post', path, { fields: invalid }).expect(400);
    await call(owner, 'post', path, { fields }).expect(201);
    await call(owner, 'post', path + '/publish').expect(200);
    await approveCurrentEvent(row.id);
    const valid = {
      choice: 'No',
      detail: 'trigger',
      nested: 'must not persist',
      phone: '+962 790000000',
      date: '2028-02-29',
      number: 0,
      consent: false,
    };
    for (const patch of [
      { phone: 'invalid' },
      { date: '2027-02-29' },
      { number: '' },
      { unknown: 'forged' },
      { choice: 'Yes', detail: '  ' },
      { choice: 'Yes', detail: 'trigger', nested: '' },
    ])
      await call(
        undefined,
        'post',
        'events/' + row.slug + '/registrations',
        guest(undefined, { ...valid, ...patch }),
      ).expect(400);
    const receipt = await call(
      undefined,
      'post',
      'events/' + row.slug + '/registrations',
      guest(undefined, valid),
    ).expect(201);
    const stored = await db.registrationAnswer.findMany({
      where: { registrationId: receipt.body.id },
      include: { formField: true },
    });
    expect(stored.map((a) => a.formField.key).sort()).toEqual([
      'choice',
      'consent',
      'date',
      'number',
      'phone',
    ]);
    expect(stored.find((a) => a.formField.key === 'consent')?.value).toBe(false);
    expect(stored.find((a) => a.formField.key === 'number')?.value).toBe(0);
  });
  it('supports an identity-only form and rejects duplicates across guest and account methods', async () => {
    const row = await event(10),
      participant = await person();
    await call(owner, 'post', base(row.id) + '/registration-form', { fields: [] }).expect(201);
    await call(owner, 'post', base(row.id) + '/registration-form/publish').expect(200);
    await approveCurrentEvent(row.id);
    const result = await call(
      undefined,
      'post',
      'events/' + row.slug + '/registrations',
      guest(participant.email, {}),
    ).expect(201);
    await call(participant, 'post', 'events/' + row.slug + '/registrations', {
      registrationType: 'ACCOUNT',
      answers: {},
    }).expect(409);
    const ticket = await db.ticket.findUniqueOrThrow({ where: { registrationId: result.body.id } });
    const confirmation = await eventEmail(participant.email);
    expect(confirmation.Text).toContain('/guest-tickets/' + ticket.id);
    expect(confirmation.HTML).toContain('cid:ventro-ticket-qr');
    await call(
      undefined,
      'get',
      'guest-tickets/' + ticket.id + '?token=' + result.body.confirmationToken,
    ).expect(200);
    await call(undefined, 'get', 'guest-tickets/' + ticket.id + '?token=' + '0'.repeat(64)).expect(
      404,
    );
    await expect(
      db.registration.create({
        data: { eventId: row.id, attendeeEmail: participant.email, attendeeName: 'Duplicate' },
      }),
    ).rejects.toMatchObject({ code: 'P2002' });
    const outsider = await person();
    await call(outsider, 'get', 'registrations/' + result.body.id + '/receipt').expect(404);
    await call(outsider, 'get', 'tickets/' + ticket.id + '/download').expect(404);
    await db.ticket.update({
      where: { id: ticket.id },
      data: { guestAccessExpiresAt: new Date(Date.now() - 1000) },
    });
    await call(
      undefined,
      'get',
      'guest-tickets/' + ticket.id + '?token=' + result.body.confirmationToken,
    ).expect(404);
  });
  it('shares the last seat between concurrent guest/account requests and keeps database uniqueness constraints', async () => {
    const row = await event(1),
      participant = await person();
    const responses = await Promise.all([
      call(undefined, 'post', 'events/' + row.slug + '/registrations', guest()),
      call(participant, 'post', 'events/' + row.slug + '/registrations', { answers }),
    ]);
    expect(responses.map((r) => r.status).sort()).toEqual([201, 409]);
    expect(await db.registration.count({ where: { eventId: row.id } })).toBe(1);
    expect(await db.ticket.count({ where: { registration: { eventId: row.id } } })).toBe(1);
    const accountEvent = await event(10);
    await call(participant, 'post', 'events/' + accountEvent.slug + '/registrations', {
      answers,
    }).expect(201);
    await expect(
      db.registration.create({
        data: {
          eventId: accountEvent.id,
          userId: participant.id,
          attendeeEmail: 'other-' + run + '@example.test',
          attendeeName: 'Duplicate user',
        },
      }),
    ).rejects.toMatchObject({ code: 'P2002' });
    await db.event.update({
      where: { id: accountEvent.id },
      data: { startsAt: new Date(Date.now() - 7200000), endsAt: new Date(Date.now() - 3600000) },
    });
    await call(undefined, 'post', 'events/' + accountEvent.slug + '/registrations', guest()).expect(
      400,
    );
    expect(await db.registration.count({ where: { eventId: accountEvent.id } })).toBe(1);
  });
  it('serializes capacity edits with in-flight registration and refuses a limit below confirmed bookings', async () => {
    const row = await event(10);
    await db.registration.create({
      data: {
        eventId: row.id,
        attendeeEmail: 'first-' + run + '@example.test',
        attendeeName: 'First',
      },
    });
    const response = await waitingRequest(
      row.id,
      (client) =>
        client.query(
          'INSERT INTO "Registration" ("id","eventId","attendeeEmail","attendeeName","updatedAt") VALUES ($1,$2,$3,$4,NOW())',
          [randomUUID(), row.id, 'second-' + run + '@example.test', 'Second'],
        ),
      () => call(owner, 'patch', base(row.id), { capacity: 1 }),
    );
    expect(response.status).toBe(409);
    expect((await db.event.findUniqueOrThrow({ where: { id: row.id } })).capacity).toBe(10);
    await call(owner, 'patch', base(row.id), { capacity: 2 }).expect(200);
    await call(undefined, 'post', 'events/' + row.slug + '/registrations', guest()).expect(409);
  });
  for (const change of ['deadline', 'cancel', 'capacity', 'schema'] as const)
    it('rechecks ' + change + ' after waiting for the event lock', async () => {
      const row = await event(10);
      const response = await waitingRequest(
        row.id,
        async (client) => {
          if (change === 'deadline')
            await client.query(
              'UPDATE "Event" SET "registrationDeadline"=NOW()-INTERVAL \'1 second\' WHERE "id"=$1',
              [row.id],
            );
          if (change === 'cancel')
            await client.query('UPDATE "Event" SET "status"=\'CANCELLED\' WHERE "id"=$1', [row.id]);
          if (change === 'capacity') {
            await client.query('UPDATE "Event" SET "capacity"=1 WHERE "id"=$1', [row.id]);
            await client.query(
              'INSERT INTO "Registration" ("id","eventId","attendeeEmail","attendeeName","updatedAt") VALUES ($1,$2,$3,$4,NOW())',
              [randomUUID(), row.id, 'capacity-' + run + '@example.test', 'Existing'],
            );
          }
          if (change === 'schema')
            await client.query(
              'INSERT INTO "FormField" ("id","registrationFormId","key","type","label","required") SELECT $1,"id",\'new_required\',\'TEXT\',\'Required\',true FROM "RegistrationForm" WHERE "eventId"=$2',
              [randomUUID(), row.id],
            );
        },
        () => call(undefined, 'post', 'events/' + row.slug + '/registrations', guest()),
      );
      expect(response.status).toBe(change === 'cancel' ? 404 : change === 'capacity' ? 409 : 400);
    });
  it('cancels account and guest registrations together and revokes their tickets without erasing history', async () => {
    const row = await event(10),
      participant = await person();
    const account = await call(participant, 'post', 'events/' + row.slug + '/registrations', {
      answers,
    }).expect(201);
    const guestReceipt = await call(
      undefined,
      'post',
      'events/' + row.slug + '/registrations',
      guest(),
    ).expect(201);
    await call(owner, 'post', base(row.id) + '/cancel').expect(200);
    expect(await db.registration.count({ where: { eventId: row.id, status: 'CANCELLED' } })).toBe(
      2,
    );
    expect(
      await db.ticket.count({
        where: { registration: { eventId: row.id }, revokedAt: { not: null } },
      }),
    ).toBe(2);
    const history = await call(participant, 'get', 'registrations/me').expect(200);
    expect(history.body.items.find((r: { id: string }) => r.id === account.body.id).status).toBe(
      'CANCELLED',
    );
    await call(participant, 'get', 'registrations/' + account.body.id + '/receipt')
      .expect(200)
      .expect((r) => expect(r.body.status).toBe('CANCELLED'));
    await call(
      undefined,
      'get',
      'registrations/' +
        guestReceipt.body.id +
        '/receipt?token=' +
        guestReceipt.body.confirmationToken,
    ).expect(404);
    expect(
      await db.ticket.count({
        where: {
          registrationId: guestReceipt.body.id as string,
          guestAccessHash: null,
          guestAccessExpiresAt: null,
          guestAccessEncrypted: null,
        },
      }),
    ).toBe(1);
    await call(owner, 'post', base(row.id) + '/publish').expect(409);
    await call(owner, 'post', base(row.id) + '/registration-form', { fields: [] }).expect(409);
  });
});

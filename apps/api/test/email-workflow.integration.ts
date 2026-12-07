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
import jsQR from 'jsqr';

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
let databaseCreated = false;
let db: InstanceType<typeof PrismaService>;
let api: ChildProcess | undefined;
let baseUrl = '';
let startupError = '';
let owner: Actor;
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
      ID: string;
      Inline?: Array<{ ContentID: string; PartID: string }>;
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

describe('Phase 5 transactional email, tickets and check-in with real isolated services', () => {
  beforeAll(async () => {
    config({ path: resolve('../../.env'), quiet: true });
    const url = new URL(process.env.DATABASE_URL!);
    if (!['localhost', '127.0.0.1'].includes(url.hostname))
      throw new Error('Local database required');
    administrative = new Client({ connectionString: url.href });
    await administrative.connect();
    await administrative.query('CREATE DATABASE "' + databaseName + '"');
    databaseCreated = true;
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
    if (databaseCreated) await administrative.query('DROP DATABASE IF EXISTS "' + databaseName + '" WITH (FORCE)');
    if (administrative) await administrative.end().catch(() => {});
  }, 30_000);

  const pathFor = (eventId: string) => 'organizations/' + organizationId + '/events/' + eventId;
  const guest = (address: string, locale = 'en') => ({
    registrationType: 'GUEST',
    guestName: 'Email guest <&>',
    guestEmail: address,
    locale,
    answers,
  });
  const uniqueEmail = () => 'email-' + randomUUID() + '@example.test';
  async function sent(registrationId: string, kind = 'EVENT_NOTIFICATION') {
    return waitFor(
      async () =>
        (await db.emailOutbox.findFirst({
          where: { registrationId, kind: kind as never, status: 'SENT' },
        })) ?? undefined,
    );
  }
  async function restart(port = 1025) {
    if (api?.exitCode === null) {
      const child = api;
      await new Promise<void>((done) => {
        child.once('exit', () => done());
        child.send('stop');
      });
    }
    startupError = '';
    api = fork(resolve('test/integration-server.mjs'), [], {
      env: { ...process.env, SMTP_PORT: String(port) },
      execArgv: [],
      silent: true,
    });
    api.stdout?.resume();
    api.stderr?.on('data', (value) => {
      startupError += String(value);
    });
    baseUrl = await new Promise<string>((ready, reject) => {
      const timeout = setTimeout(() => reject(Error('Email test API startup timed out')), 45000);
      api!.once('message', (message: unknown) => {
        clearTimeout(timeout);
        if (
          message &&
          typeof message === 'object' &&
          'port' in message &&
          typeof message.port === 'number'
        )
          ready('http://127.0.0.1:' + message.port);
        else reject(Error('Unexpected API readiness'));
      });
      api!.once('exit', () => reject(Error('Email test API exited before readiness')));
    });
  }
  it.each(['en', 'ar'])(
    'delivers a branded guest confirmation, independently decodes its actual CID QR and accesses the scoped ticket: %s',
    async (locale) => {
      const row = await event(10);
      await db.event.update({
        where: { id: row.id },
        data: {
          timezone: 'America/New_York',
          locationType: 'ONLINE',
          onlineUrl: 'https://meeting.example/join',
        },
      });
      const cover = await sharp({
        create: { width: 120, height: 60, channels: 3, background: '#101b35' },
      })
        .png()
        .toBuffer();
      await db.eventMedia.create({
        data: {
          eventId: row.id,
          kind: 'COVER',
          data: cover,
          mimeType: 'image/png',
          digest: 'a'.repeat(64),
        },
      });
      const address = uniqueEmail();
      const response = await call(
        undefined,
        'post',
        'events/' + row.slug + '/registrations',
        guest(address, locale),
      ).expect(201);
      const ticket = await db.ticket.findUniqueOrThrow({
        where: { registrationId: response.body.id },
      });
      expect(ticket.guestAccessEncrypted).toMatch(/^v1\./);
      expect(ticket.guestAccessEncrypted).not.toContain(response.body.confirmationToken);
      expect(
        (await db.registration.findUniqueOrThrow({ where: { id: response.body.id } })).locale,
      ).toBe(locale);
      const message = await eventEmail(
        address,
        locale === 'ar' ? 'تم تأكيد تسجيلك وتذكرتك جاهزة' : 'Your VENTRO registration is confirmed',
      );
      const accepted = await sent(response.body.id);
      expect(accepted.providerAcceptedAt).toBeInstanceOf(Date);
      expect(accepted.providerMessageId).toContain(accepted.id);
      expect(accepted.providerResponseCode).toBe('250');
      expect(accepted.encryptedPayload).toBe('');
      for (const value of [
        'Email guest <&>',
        'Registration fixture',
        'America/New_York',
        'https://meeting.example/join',
        ticket.id,
      ])
        expect(message.Text).toContain(value);
      expect(message.HTML).toContain('dir="' + (locale === 'ar' ? 'rtl' : 'ltr') + '"');
      expect(message.HTML).toContain('cid:ventro-logo');
      expect(message.HTML).toContain('cid:ventro-event-cover');
      const qr = message.Inline?.find((attachment) => attachment.ContentID === 'ventro-ticket-qr');
      expect(qr).toBeDefined();
      const imageResponse = await fetch(
        'http://127.0.0.1:8025/api/v1/message/' + message.ID + '/part/' + qr!.PartID,
      );
      expect(imageResponse.status).toBe(200);
      const pixels = await sharp(Buffer.from(await imageResponse.arrayBuffer()))
        .ensureAlpha()
        .raw()
        .toBuffer({ resolveWithObject: true });
      const decoded = jsQR(
        new Uint8ClampedArray(pixels.data),
        pixels.info.width,
        pixels.info.height,
      );
      expect(decoded?.data).toBe('ventro:ticket:' + ticket.credential);
      expect(decoded?.data).not.toContain(address);
      const ticketLink = message.Text.split(/\s+/).find(
        (line) => line.startsWith(origin + '/') && line.includes('/guest-tickets/'),
      )!;
      const url = new URL(ticketLink);
      const token = url.searchParams.get('token')!;
      expect(token).toBe(response.body.confirmationToken);
      const scoped = 'guest-tickets/' + ticket.id + '?token=' + token;
      await call(undefined, 'get', scoped).expect(200);
      const pdf = await call(
        undefined,
        'get',
        'guest-tickets/' + ticket.id + '/download?token=' + token,
      ).expect(200);
      expect(Buffer.from(pdf.body).subarray(0, 4).toString()).toBe('%PDF');
      await call(undefined, 'get', 'guest-tickets/' + randomUUID() + '?token=' + token).expect(404);
      await call(
        undefined,
        'get',
        'guest-tickets/' + ticket.id + '?token=' + '0'.repeat(64),
      ).expect(404);
    },
  );
  it('uses account ticket access and enforces current email preferences', async () => {
    const row = await event(10);
    const account = await person('ar');
    const registered = await call(account, 'post', 'events/' + row.slug + '/registrations', {
      answers,
    }).expect(201);
    const message = await eventEmail(account.email, 'تم تأكيد تسجيلك وتذكرتك جاهزة');
    expect(message.Text).toContain('/ar/tickets');
    expect(message.Text).not.toContain('?token=');
    expect((await call(account, 'get', 'tickets/me').expect(200)).body.items).toHaveLength(1);
    await sent(registered.body.id);
    const optedOut = await person();
    await db.notificationPreference.create({
      data: {
        userId: optedOut.id,
        registrationEmail: false,
        eventEmail: false,
        certificateEmail: false,
      },
    });
    const result = await call(optedOut, 'post', 'events/' + row.slug + '/registrations', {
      answers,
    }).expect(201);
    expect(result.body.emailNotificationQueued).toBe(false);
    expect(
      await db.emailOutbox.count({
        where: { registrationId: result.body.id, kind: 'EVENT_NOTIFICATION' },
      }),
    ).toBe(0);
    expect((await call(optedOut, 'get', 'tickets/me').expect(200)).body.items).toHaveLength(1);
  });
  it('rejects invalid, cross-event, duplicate, revoked and unauthorized scans and persists event/session audit records', async () => {
    const row = await event(10);
    const address = uniqueEmail();
    const registration = await call(
      undefined,
      'post',
      'events/' + row.slug + '/registrations',
      guest(address),
    ).expect(201);
    const ticket = await db.ticket.findUniqueOrThrow({
      where: { registrationId: registration.body.id },
    });
    const scanPath = pathFor(row.id) + '/check-in/scan';
    const staff = await person();
    await db.organizationMember.create({
      data: { organizationId, userId: staff.id, role: 'CHECK_IN_STAFF' },
    });
    const participant = await person();
    await db.organizationMember.create({
      data: { organizationId, userId: participant.id, role: 'PARTICIPANT' },
    });
    await call(participant, 'post', scanPath, { credential: ticket.credential }).expect(403);
    await call(undefined, 'post', scanPath, { credential: ticket.credential }).expect(401);
    await call(staff, 'post', scanPath, { credential: 'not-a-ticket' }).expect(400);
    await call(staff, 'post', scanPath, { credential: randomUUID() }).expect(404);
    const other = await event(10);
    await call(staff, 'post', pathFor(other.id) + '/check-in/scan', {
      credential: ticket.credential,
    }).expect(404);
    const results = await Promise.all([
      call(staff, 'post', scanPath, { credential: ticket.credential }),
      call(staff, 'post', scanPath, { credential: ticket.credential }),
    ]);
    expect(results.map((result) => result.status).sort()).toEqual([200, 409]);
    expect(await db.checkIn.count({ where: { ticketId: ticket.id } })).toBe(1);
    const session = await db.eventSession.create({
      data: { eventId: row.id, title: 'Session', startsAt: row.startsAt!, endsAt: row.endsAt! },
    });
    await call(staff, 'post', scanPath, {
      credential: ticket.credential,
      sessionId: randomUUID(),
    }).expect(404);
    await call(staff, 'post', scanPath, {
      credential: ticket.credential,
      sessionId: session.id,
    }).expect(200);
    await call(staff, 'post', scanPath, {
      credential: ticket.credential,
      sessionId: session.id,
    }).expect(409);
    await call(
      staff,
      'post',
      'organizations/' + organizationId + '/tickets/' + ticket.id + '/revoke',
    ).expect(403);
    await call(
      owner,
      'post',
      'organizations/' + organizationId + '/tickets/' + ticket.id + '/revoke',
    ).expect(200);
    await call(staff, 'post', scanPath, {
      credential: ticket.credential,
      sessionId: session.id,
    }).expect(409);
    const actions = (await db.auditLog.findMany({ where: { organizationId } })).map(
      (log) => log.action,
    );
    expect(actions).toContain('EVENT_CHECKED_IN');
    expect(actions).toContain('SESSION_ATTENDANCE_RECORDED');
    expect(actions).toContain('TICKET_REVOKED');
  });
  it('captures the email audience after a transaction wait instead of its earlier start', async () => {
    const row = await event(10);
    const { EmailService } = compiled(
      '../dist/auth/email.service.js',
    ) as typeof import('../dist/auth/email.service.js');
    const service = new EmailService(
      db,
      new ConfigService(validateEnvironment(process.env)) as never,
      { warn: () => {} } as never,
      {} as never,
    );
    try {
      await db.$transaction(async (tx) => {
        await new Promise((ready) => setTimeout(ready, 25));
        const [boundary] = await tx.$queryRaw<
          Array<{ now: Date }>
        >`SELECT clock_timestamp() AS "now"`;
        const campaign = await service.enqueueCampaign(tx, row.id, 'EVENT_CANCELLED', randomUUID());
        expect(campaign.createdAt.getTime()).toBeGreaterThanOrEqual(boundary!.now.getTime());
      });
    } finally {
      await service.onModuleDestroy();
    }
  });
  it('fans out event updates and cancellation once, keeps guest access scoped, and omits cancelled admission QR', async () => {
    const row = await event(10);
    const address = uniqueEmail();
    const registration = await call(
      undefined,
      'post',
      'events/' + row.slug + '/registrations',
      guest(address, 'ar'),
    ).expect(201);
    await sent(registration.body.id);
    await call(owner, 'patch', pathFor(row.id), { venue: 'Updated venue' }).expect(200);
    const updated = await eventEmail(address, 'تم تحديث فعاليتك في VENTRO');
    expect(updated.Text).toContain('Updated venue');
    expect(updated.Text).toContain('/ar/guest-tickets/');
    expect(
      new URL(
        updated.Text.split(/\s+/).find((line) => line.includes('/guest-tickets/'))!,
      ).searchParams.get('token'),
    ).toBe(registration.body.confirmationToken);
    await sent(registration.body.id, 'EVENT_UPDATED');
    const campaignsBefore = await db.emailCampaign.count({
      where: { eventId: row.id, kind: 'EVENT_UPDATED' },
    });
    await call(owner, 'patch', pathFor(row.id), { venue: 'Updated venue' }).expect(200);
    expect(
      await db.emailCampaign.count({ where: { eventId: row.id, kind: 'EVENT_UPDATED' } }),
    ).toBe(campaignsBefore);
    await call(owner, 'post', pathFor(row.id) + '/cancel').expect(200);
    const cancelled = await eventEmail(address, 'تم إلغاء فعاليتك في VENTRO');
    expect(cancelled.HTML).not.toContain('cid:ventro-ticket-qr');
    expect(cancelled.Text).not.toContain('?token=');
    expect(cancelled.Text).toContain('Registration fixture');
    await sent(registration.body.id, 'EVENT_CANCELLED');
    expect(
      await db.emailOutbox.count({
        where: { registrationId: registration.body.id, kind: 'EVENT_CANCELLED' },
      }),
    ).toBe(1);
  });
  it('reconciles a due reminder after restart and does not duplicate a completed campaign', async () => {
    const row = await event(10);
    const address = uniqueEmail();
    const registration = await call(
      undefined,
      'post',
      'events/' + row.slug + '/registrations',
      guest(address),
    ).expect(201);
    await sent(registration.body.id);
    const expiredTicket = await db.ticket.findUniqueOrThrow({
      where: { registrationId: registration.body.id },
    });
    await db.ticket.update({
      where: { id: expiredTicket.id },
      data: { guestAccessExpiresAt: new Date(Date.now() - 1000) },
    });
    await db.event.update({
      where: { id: row.id },
      data: { startsAt: new Date(Date.now() + 3600000), endsAt: new Date(Date.now() + 7200000) },
    });
    await restart();
    const reminder = await eventEmail(address, 'Your VENTRO event reminder');
    expect(reminder.HTML).toContain('cid:ventro-ticket-qr');
    const renewedLink = new URL(
      reminder.Text.split(/\s+/).find((line) => line.includes('/guest-tickets/'))!,
    );
    const renewedToken = renewedLink.searchParams.get('token')!;
    expect(renewedToken).not.toBe(registration.body.confirmationToken);
    await call(
      undefined,
      'get',
      'guest-tickets/' + expiredTicket.id + '?token=' + registration.body.confirmationToken,
    ).expect(404);
    await call(
      undefined,
      'get',
      'guest-tickets/' + expiredTicket.id + '?token=' + renewedToken,
    ).expect(200);
    const delivered = await sent(registration.body.id, 'EVENT_REMINDER');
    await restart();
    await new Promise((ready) => setTimeout(ready, 2500));
    expect(
      await db.emailOutbox.count({
        where: { registrationId: registration.body.id, kind: 'EVENT_REMINDER' },
      }),
    ).toBe(1);
    expect((await db.emailOutbox.findUniqueOrThrow({ where: { id: delivered.id } })).attempts).toBe(
      1,
    );
  });
  it('creates a certificate email only after the real PDF is generated and recovers a lost generation job', async () => {
    const row = await event(10);
    const account = await person();
    const registration = await call(account, 'post', 'events/' + row.slug + '/registrations', {
      answers,
    }).expect(201);
    const ticket = await db.ticket.findUniqueOrThrow({
      where: { registrationId: registration.body.id },
    });
    await call(owner, 'post', pathFor(row.id) + '/check-in/scan', {
      credential: ticket.credential,
    }).expect(200);
    await db.event.update({
      where: { id: row.id },
      data: { startsAt: new Date(Date.now() - 7200000), endsAt: new Date(Date.now() - 3600000) },
    });
    const template = await call(owner, 'post', pathFor(row.id) + '/certificate-templates', {
      name: 'Email certificate',
      learningHours: 1,
      requiresEventCheckIn: true,
    }).expect(201);
    // A committed PENDING row without a Redis job simulates the original crash window.
    const certificate = await db.certificate.create({
      data: {
        eventId: row.id,
        organizationId,
        registrationId: registration.body.id,
        templateId: template.body.id,
        recipientName: 'Registration test participant',
        eventTitle: row.title,
      },
    });
    const email = await eventEmail(account.email, 'Your VENTRO certificate is ready');
    expect(email.HTML).not.toContain('cid:ventro-ticket-qr');
    expect(email.Text).toContain('/en/certificates/verify/' + certificate.verificationId);
    const pdf = await call(account, 'get', 'certificates/' + certificate.id + '/download').expect(
      200,
    );
    expect(Buffer.from(pdf.body).subarray(0, 4).toString()).toBe('%PDF');
    await sent(registration.body.id, 'CERTIFICATE_NOTIFICATION');
    await call(
      owner,
      'post',
      pathFor(row.id) + '/certificate-templates/' + template.body.id + '/issue',
    ).expect(200);
    expect(await db.emailOutbox.count({ where: { certificateId: certificate.id } })).toBe(1);
  });
  it('retains encrypted intent on SMTP failure, backs off and succeeds after provider recovery', async () => {
    await restart(65534);
    const row = await event(10);
    const address = uniqueEmail();
    const registration = await call(
      undefined,
      'post',
      'events/' + row.slug + '/registrations',
      guest(address),
    ).expect(201);
    const failed = await waitFor(
      async () =>
        (await db.emailOutbox.findFirst({
          where: { registrationId: registration.body.id, status: 'PENDING', attempts: { gt: 0 } },
        })) ?? undefined,
    );
    expect(failed.providerAcceptedAt).toBeNull();
    expect(failed.sentAt).toBeNull();
    expect(['ECONNREFUSED', 'ESOCKET']).toContain(failed.lastFailureCode);
    expect(failed.encryptedPayload).toMatch(/^v1\./);
    expect(failed.encryptedPayload).not.toContain(address);
    expect(failed.nextAttemptAt.getTime()).toBeGreaterThan(failed.createdAt.getTime());
    await db.emailOutbox.update({
      where: { id: failed.id },
      data: { nextAttemptAt: new Date(Date.now() + 60000) },
    });
    await new Promise((ready) => setTimeout(ready, 2500));
    expect((await db.emailOutbox.findUniqueOrThrow({ where: { id: failed.id } })).attempts).toBe(
      failed.attempts,
    );
    await restart();
    await db.emailOutbox.update({ where: { id: failed.id }, data: { nextAttemptAt: new Date(0) } });
    await eventEmail(address);
    const recovered = await sent(registration.body.id);
    expect(recovered.id).toBe(failed.id);
    expect(recovered.attempts).toBeGreaterThan(1);
    expect(recovered.lastFailureCode).toBeNull();
    expect(recovered.providerAcceptedAt).not.toBeNull();
  });
  it('bounds exhausted retries, recovers expired leases and cancels obsolete ticket emails', async () => {
    await restart(65534);
    const row = await event(10);
    const address = uniqueEmail();
    const registration = await call(
      undefined,
      'post',
      'events/' + row.slug + '/registrations',
      guest(address),
    ).expect(201);
    const pending = await waitFor(
      async () =>
        (await db.emailOutbox.findFirst({
          where: { registrationId: registration.body.id, status: 'PENDING', attempts: { gt: 0 } },
        })) ?? undefined,
    );
    await db.emailOutbox.update({
      where: { id: pending.id },
      data: { attempts: 7, nextAttemptAt: new Date(0) },
    });
    const exhausted = await waitFor(
      async () =>
        (await db.emailOutbox.findFirst({ where: { id: pending.id, status: 'FAILED' } })) ??
        undefined,
    );
    expect(exhausted.attempts).toBe(8);
    expect(exhausted.encryptedPayload).toBe('');
    const { encryptPayload } = compiled(
      '../dist/auth/crypto.js',
    ) as typeof import('../dist/auth/crypto.js');
    const recoveredAddress = uniqueEmail();
    const expiredLease = await db.emailOutbox.create({
      data: {
        kind: 'PASSWORD_CHANGED',
        status: 'PROCESSING',
        attempts: 1,
        leaseToken: randomUUID(),
        leaseUntil: new Date(Date.now() - 1000),
        expiresAt: new Date(Date.now() + 60000),
        encryptedPayload: encryptPayload(process.env.AUTH_SECRET!, {
          to: recoveredAddress,
          locale: 'en',
        }),
      },
    });
    const obsoleteAddress = uniqueEmail();
    const obsolete = await call(
      undefined,
      'post',
      'events/' + row.slug + '/registrations',
      guest(obsoleteAddress),
    ).expect(201);
    const obsoleteTicket = await db.ticket.findUniqueOrThrow({
      where: { registrationId: obsolete.body.id },
    });
    await call(
      owner,
      'post',
      'organizations/' + organizationId + '/tickets/' + obsoleteTicket.id + '/revoke',
    ).expect(200);
    await restart();
    await waitFor(
      async () =>
        (await db.emailOutbox.findFirst({ where: { id: expiredLease.id, status: 'SENT' } })) ??
        undefined,
    );
    await waitFor(
      async () =>
        (await db.emailOutbox.findFirst({
          where: { registrationId: obsolete.body.id, status: 'CANCELLED' },
        })) ?? undefined,
    );
    expect((await db.emailOutbox.findUniqueOrThrow({ where: { id: pending.id } })).attempts).toBe(
      8,
    );
    expect(
      (await db.emailOutbox.findUniqueOrThrow({ where: { id: expiredLease.id } })).leaseToken,
    ).toBeNull();
  });
});

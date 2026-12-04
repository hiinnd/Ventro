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
import Redis from 'ioredis';
import { io } from 'socket.io-client';
const compiled = createRequire(import.meta.url);
const { PrismaService } = compiled(
  '../dist/database/prisma.service.js',
) as typeof import('../dist/database/prisma.service.js');
const { validateEnvironment } = compiled(
  '../dist/config/environment.js',
) as typeof import('../dist/config/environment.js');
const { tokenHash, privateIdentifier } = compiled(
  '../dist/auth/crypto.js',
) as typeof import('../dist/auth/crypto.js');
type Actor = { id: string; email: string; cookie: string };
const run = randomUUID().replaceAll('-', ''),
  database = 'ventro_org_it_' + run,
  origin = 'http://127.0.0.1:3000';
const password = 'Isolated security regression ' + run;
const servers: Array<{ child: ChildProcess; url: string; logs: string }> = [];
const secrets: string[] = [password];
let db: InstanceType<typeof PrismaService>,
  admin: Client,
  passwordHash: string,
  created = false,
  sequence = 0;
let owner: Actor, foreign: Actor, staff: Actor, participant: Actor, unverified: Actor;
function call(
  actor: Actor | undefined,
  method: 'get' | 'post' | 'patch',
  path: string,
  body?: object,
  server = 0,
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
  const server = { child, url: '', logs: '' };
  servers.push(server);
  child.stdout?.on('data', (value) => {
    server.logs += String(value);
  });
  child.stderr?.on('data', (value) => {
    server.logs += String(value);
  });
  server.url = await new Promise<string>((done, reject) => {
    const timer = setTimeout(() => reject(Error('Owned security API startup timeout')), 60000);
    child.once('message', (value: { port?: number }) => {
      clearTimeout(timer);
      if (typeof value?.port === 'number') done('http://127.0.0.1:' + value.port);
      else reject(Error('Invalid readiness'));
    });
    child.once('exit', () => {
      clearTimeout(timer);
      reject(Error('Owned security API exited'));
    });
  });
}
function cookie(result: request.Response) {
  const value = (result.headers['set-cookie'] as unknown as string[])[0]!.split(';')[0]!;
  secrets.push(value.split('=')[1]!);
  return value;
}
async function login(actor: Pick<Actor, 'email'>) {
  return cookie(
    await call(undefined, 'post', 'auth/login', { email: actor.email, password }).expect(200),
  );
}
async function person(verified = true, platform = false) {
  const user = await db.user.create({
    data: {
      email: `security-${run}-${++sequence}@example.test`,
      name: 'Security fixture',
      passwordHash,
      emailVerifiedAt: verified ? new Date() : null,
      platformRole: platform ? 'PLATFORM_ADMIN' : 'USER',
    },
  });
  return { id: user.id, email: user.email, cookie: await login(user) };
}
async function organization(actor = owner) {
  return db.organization.create({
    data: {
      approvalStatus: 'APPROVED', // Previously reviewed isolated fixture; normal API creations remain unapproved.

      name: 'Security tenant ' + ++sequence,
      slug: 'security-' + randomUUID(),
      members: {
        create: [
          { userId: actor.id, role: 'OWNER' },
          ...(actor.id === owner.id ? [{ userId: staff.id, role: 'CHECK_IN_STAFF' as const }] : []),
        ],
      },
    },
  });
}
async function event(organizationId: string) {
  const category = await db.eventCategory.create({
    data: { organizationId, name: 'Security category ' + ++sequence },
  });
  return db.event.create({
    data: {
      approvalStatus: 'APPROVED', // Previously reviewed isolated fixture; normal API creations remain unapproved.

      organizationId,
      categoryId: category.id,
      title: 'Security fixture event',
      description: 'Actual isolated event data',
      slug: 'security-' + randomUUID(),
      venue: 'Amman',
      visibility: 'PUBLIC',
      status: 'PUBLISHED',
      startsAt: new Date(Date.now() + 86400000),
      endsAt: new Date(Date.now() + 90000000),
      registrationForm: { create: { status: 'PUBLISHED' } },
    },
  });
}
async function guest(slug: string) {
  const result = await call(undefined, 'post', `events/${slug}/registrations`, {
    registrationType: 'GUEST',
    guestName: 'Private guest fixture',
    guestEmail: `guest-${run}-${++sequence}@example.test`,
    locale: 'en',
    answers: {},
  }).expect(201);
  const ticket = await db.ticket.findUniqueOrThrow({
    where: { registrationId: result.body.id as string },
  });
  const token = result.body.confirmationToken as string;
  secrets.push(token);
  return {
    ticket,
    token,
    registrationId: result.body.id as string,
    path: `guest-tickets/${ticket.id}?token=${token}`,
  };
}
describe('Phase 10 security regression on isolated PostgreSQL, Redis and two API processes', () => {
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
      AUTH_RATE_NAMESPACE: 'security-it-' + run,
      LOG_LEVEL: 'info',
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
      { env: process.env, stdio: 'pipe', timeout: 90000 },
    );
    db = new PrismaService(new ConfigService(validateEnvironment(process.env)));
    passwordHash = await hash(password, { type: argon2id });
    await start();
    await start();
    owner = await person();
    foreign = await person();
    staff = await person();
    participant = await person();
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
  it('enforces invitation budgets across recipients, separate sessions and API processes', async () => {
    const actor = await person(),
      org = await organization(actor),
      secondSession = { ...actor, cookie: await login(actor) };
    const redis = new Redis(process.env.REDIS_URL!, {
      connectTimeout: 2000,
      maxRetriesPerRequest: 1,
    });
    redis.on('error', () => undefined);
    try {
      await redis.set(
        process.env.AUTH_RATE_NAMESPACE +
          ':org-invite:account:' +
          privateIdentifier(process.env.AUTH_SECRET!, 'user:' + actor.id),
        '55',
        'EX',
        900,
      );
    } finally {
      await redis.quit();
    }
    for (let i = 0; i < 5; i++)
      await call(
        i % 2 ? actor : secondSession,
        'post',
        `organizations/${org.id}/invitations`,
        { email: `invite-${run}-${i}@example.test`, role: 'PARTICIPANT' },
        i % 2,
      ).expect(201);
    const limited = await call(
      secondSession,
      'post',
      `organizations/${org.id}/invitations`,
      { email: `invite-${run}-sixth@example.test`, role: 'PARTICIPANT' },
      1,
    ).expect(429);
    expect(Number(limited.headers['retry-after'])).toBeGreaterThan(0);
    expect(await db.organizationInvitation.count({ where: { organizationId: org.id } })).toBe(5);
  });
  it('enforces the renewal limit after each real cookie rotation', async () => {
    const actor = await person();
    for (let i = 0; i < 10; i++) {
      const result = await call(actor, 'post', 'auth/renew', {}, i % 2).expect(200);
      actor.cookie = cookie(result);
    }
    await call(actor, 'post', 'auth/renew', {}, 1).expect(429);
    await call(actor, 'get', 'auth/session').expect(200);
  });
  it('applies the shared authenticated request budget to optional AI endpoints before provider work', async () => {
    const actor = await person(),
      org = await organization(actor);
    const redis = new Redis(process.env.REDIS_URL!, {
      connectTimeout: 2000,
      maxRetriesPerRequest: 1,
    });
    redis.on('error', () => undefined);
    try {
      // Simulate an exhausted budget only in this owned fixture namespace.
      const key =
        process.env.AUTH_RATE_NAMESPACE +
        ':org-read:account:' +
        privateIdentifier(process.env.AUTH_SECRET!, 'user:' + actor.id);
      await redis.set(key, '300', 'EX', 60);
      await call(actor, 'get', `organizations/${org.id}/ai`).expect(429);
    } finally {
      await redis.quit();
    }
  });
  it('rejects revoked guest capabilities for JSON, PDF and receipt, including legacy rows retaining a hash', async () => {
    const org = await organization(),
      e = await event(org.id),
      g = await guest(e.slug);
    await call(undefined, 'get', g.path).expect(200);
    await call(staff, 'post', `organizations/${org.id}/tickets/${g.ticket.id}/revoke`).expect(403);
    await call(owner, 'post', `organizations/${org.id}/tickets/${g.ticket.id}/revoke`).expect(200);
    const saved = await db.ticket.findUniqueOrThrow({ where: { id: g.ticket.id } });
    expect(saved.guestAccessHash).toBeNull();
    expect(saved.guestAccessExpiresAt).toBeNull();
    expect(saved.guestAccessEncrypted).toBeNull();
    await db.ticket.update({
      where: { id: g.ticket.id },
      data: {
        guestAccessHash: tokenHash(g.token),
        guestAccessExpiresAt: new Date(Date.now() + 600000),
      },
    });
    for (const path of [
      g.path,
      `guest-tickets/${g.ticket.id}/download?token=${g.token}`,
      `registrations/${g.registrationId}/receipt?token=${g.token}`,
    ])
      await call(undefined, 'get', path).expect(404);
    await call(staff, 'post', `organizations/${org.id}/events/${e.id}/check-in/scan`, {
      credential: g.ticket.credential,
    }).expect(409);
  });
  it('rejects guest access after cancellation or archival while preserving authenticated cancelled history', async () => {
    const org = await organization(),
      e = await event(org.id),
      g = await guest(e.slug);
    await call(participant, 'post', `events/${e.slug}/registrations`, {
      registrationType: 'ACCOUNT',
      answers: {},
    }).expect(201);
    await db.organization.update({ where: { id: org.id }, data: { archivedAt: new Date() } });
    await call(undefined, 'get', g.path).expect(404);
    await call(
      undefined,
      'get',
      `registrations/${g.registrationId}/receipt?token=${g.token}`,
    ).expect(404);
    await db.organization.update({ where: { id: org.id }, data: { archivedAt: null } });
    await call(undefined, 'get', g.path).expect(200);
    await call(owner, 'post', `organizations/${org.id}/events/${e.id}/cancel`).expect(200);
    await call(undefined, 'get', g.path).expect(404);
    await call(
      undefined,
      'get',
      `registrations/${g.registrationId}/receipt?token=${g.token}`,
    ).expect(404);
    const account = await db.registration.findUniqueOrThrow({
      where: { eventId_userId: { eventId: e.id, userId: participant.id } },
    });
    expect(
      (await call(participant, 'get', `registrations/${account.id}/receipt`).expect(200)).body
        .status,
    ).toBe('CANCELLED');
    expect(
      (await call(participant, 'get', 'tickets/me').expect(200)).body.items.some(
        (row: { revokedAt: string | null }) => row.revokedAt,
      ),
    ).toBe(true);
  });
  it('denies invalid, expired and claimed guest tokens without exposing participant information', async () => {
    const org = await organization(),
      e = await event(org.id),
      g = await guest(e.slug);
    await call(undefined, 'get', `guest-tickets/${g.ticket.id}?token=${'0'.repeat(64)}`).expect(
      404,
    );
    await call(undefined, 'get', `guest-tickets/${g.ticket.id}?token=invalid`).expect(400);
    await db.ticket.update({
      where: { id: g.ticket.id },
      data: { guestAccessExpiresAt: new Date(Date.now() - 1) },
    });
    await call(undefined, 'get', g.path).expect(404);
    await db.registration.update({
      where: { id: g.registrationId },
      data: { userId: participant.id },
    });
    await db.ticket.update({
      where: { id: g.ticket.id },
      data: { guestAccessExpiresAt: new Date(Date.now() + 600000) },
    });
    await call(undefined, 'get', g.path).expect(404);
    await call(foreign, 'get', `tickets/${g.ticket.id}/download`).expect(404);
  });
  it('isolates organizations, uploads, exports, certificates, notifications and platform operations', async () => {
    const org = await organization(),
      other = await organization(foreign),
      e = await event(org.id),
      g = await guest(e.slug);
    for (const path of [
      `organizations/${org.id}`,
      `organizations/${org.id}/dashboard/analytics`,
      `organizations/${org.id}/events/${e.id}/registrations`,
      `organizations/${org.id}/events/${e.id}/registrations/export`,
      `organizations/${org.id}/events/${e.id}/certificates`,
      `organizations/${org.id}/logo`,
    ])
      await call(foreign, 'get', path).expect(403);
    await call(staff, 'get', `organizations/${org.id}/events/${e.id}/registrations/export`).expect(
      403,
    );
    await call(foreign, 'post', `organizations/${org.id}/events/${e.id}/check-in/scan`, {
      credential: g.ticket.credential,
    }).expect(403);
    await call(owner, 'post', `organizations/${other.id}/events`).expect(403);
    await call(owner, 'patch', `organizations/${org.id}/events/${e.id}`, {
      organizationId: other.id,
    }).expect(400);
    await call(owner, 'get', 'platform/manage/users').expect(403);
    await call(unverified, 'get', 'notifications').expect(403);
    await call(undefined, 'get', `organizations/${org.id}`).expect(401);
    const elevated = await person(true, true);
    await call(elevated, 'get', `organizations/${org.id}`).expect(403);
  });
  it('rejects expired, revoked and credential-version-invalid sessions on both API processes', async () => {
    for (const kind of ['expired', 'revoked', 'version']) {
      const actor = await person();
      if (kind === 'expired')
        await db.session.updateMany({
          where: { userId: actor.id },
          data: { expiresAt: new Date(Date.now() - 1) },
        });
      else if (kind === 'revoked') await db.session.deleteMany({ where: { userId: actor.id } });
      else
        await db.user.update({
          where: { id: actor.id },
          data: { credentialVersion: { increment: 1 } },
        });
      for (const index of [0, 1])
        await call(actor, 'get', 'auth/session', undefined, index).expect(401);
    }
    await call(
      { ...owner, cookie: 'ventro_session=' + 'f'.repeat(64) },
      'get',
      'auth/session',
    ).expect(401);
  });
  it('treats SQL and HTML payloads as data, rejects CSRF and protects image decoding', async () => {
    const before = await db.user.count(),
      injection = "'; DROP TABLE User; --";
    await call(undefined, 'get', 'events?q=' + encodeURIComponent(injection)).expect(200);
    expect(await db.user.count()).toBe(before);
    const markup = '<img src=x onerror=window.__securityProbe=true>';
    const profile = await call(owner, 'patch', 'auth/profile', {
      name: markup,
      locale: 'en',
    }).expect(200);
    expect(profile.body.name).toBe(markup);
    expect(profile.headers['content-type']).toContain('application/json');
    expect(profile.headers['x-content-type-options']).toBe('nosniff');
    await request(servers[0]!.url)
      .patch('/api/v1/auth/profile')
      .set('Cookie', owner.cookie)
      .set('Origin', 'https://attacker.example')
      .send({ name: 'CSRF probe', locale: 'en' })
      .expect(403);
    const org = await organization();
    await request(servers[0]!.url)
      .post(`/api/v1/organizations/${org.id}/logo`)
      .set('Cookie', owner.cookie)
      .set('Origin', origin)
      .set('X-Ventro-CSRF', '1')
      .attach(
        'logo',
        Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>'),
        { filename: 'fake.png', contentType: 'image/png' },
      )
      .expect(400);
    expect(await db.organizationLogo.count({ where: { organizationId: org.id } })).toBe(0);
  });
  it('limits public event reads independently and does not trust a forged forwarding address', async () => {
    const redis = new Redis(process.env.REDIS_URL!, {
      connectTimeout: 2000,
      maxRetriesPerRequest: 1,
    });
    redis.on('error', () => undefined);
    try {
      const key =
        process.env.AUTH_RATE_NAMESPACE +
        ':public-event:network:' +
        privateIdentifier(process.env.AUTH_SECRET!, '127.0.0.1');
      await redis.set(key, '600', 'EX', 60);
      await request(servers[0]!.url)
        .get('/api/v1/events')
        .set('X-Forwarded-For', '198.51.100.123')
        .expect(429);
      await call(owner, 'get', 'auth/session').expect(200);
    } finally {
      await redis.quit();
    }
  });
  it('bounds Socket.IO handshakes before session access and ignores spoofed forwarding headers', async () => {
    const redis = new Redis(process.env.REDIS_URL!, {
      connectTimeout: 2000,
      maxRetriesPerRequest: 1,
    });
    redis.on('error', () => undefined);
    const socket = io(servers[1]!.url + '/engagement', {
      autoConnect: false,
      forceNew: true,
      reconnection: false,
      transports: ['websocket'],
      extraHeaders: { Origin: origin, Cookie: owner.cookie, 'X-Forwarded-For': '198.51.100.124' },
    });
    try {
      for (const address of ['127.0.0.1', '::ffff:127.0.0.1']) {
        const key =
          process.env.AUTH_RATE_NAMESPACE +
          ':engagement:connect:' +
          privateIdentifier(process.env.AUTH_SECRET!, address);
        await redis.set(key, '600', 'EX', 60);
      }
      const error = await new Promise<Error & { data?: { code: string } }>((done, reject) => {
        const timer = setTimeout(() => reject(Error('Connection rate rejection timeout')), 10000);
        socket.once('connect_error', (error) => {
          clearTimeout(timer);
          done(error);
        });
        socket.once('connect', () => {
          clearTimeout(timer);
          reject(Error('Connection budget was bypassed'));
        });
        socket.connect();
      });
      expect(error.data?.code).toBe('RATE_LIMITED');
      await call(owner, 'get', 'auth/session').expect(200);
    } finally {
      socket.close();
      await redis.quit();
    }
  });
  it('omits bearer tokens, passwords and guest query secrets from captured API logs', async () => {
    // Flush a final request before inspecting the actual child-process log output.
    await call(owner, 'get', 'auth/session').expect(200);
    for (const server of servers)
      for (const secret of secrets)
        if (server.logs.includes(secret))
          throw Error('Sensitive fixture credential appeared in API logs');
    expect(servers.some((server) => server.logs.includes('request completed'))).toBe(true);
  });
});

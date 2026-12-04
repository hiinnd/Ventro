import { createRequire } from 'node:module';
import { randomUUID } from 'node:crypto';
import { execFileSync, fork, type ChildProcess } from 'node:child_process';
import { resolve } from 'node:path';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { ConfigService } from '@nestjs/config';
import { Client } from 'pg';
import { config } from 'dotenv';
import { argon2id, hash } from 'argon2';
import request from 'supertest';
import { io, type Socket } from 'socket.io-client';
import Redis from 'ioredis';
import {
  engagementPollSchema,
  engagementStateSchema,
  type EngagementState,
  type EngagementView,
} from '@ventro/types';
const compiled = createRequire(import.meta.url);
const { PrismaService } = compiled(
  '../dist/database/prisma.service.js',
) as typeof import('../dist/database/prisma.service.js');
const { validateEnvironment } = compiled(
  '../dist/config/environment.js',
) as typeof import('../dist/config/environment.js');
const { privateIdentifier } = compiled(
  '../dist/auth/crypto.js',
) as typeof import('../dist/auth/crypto.js');
const run = randomUUID().replaceAll('-', '');
const databaseName = 'ventro_org_it_' + run;
const origin = 'http://127.0.0.1:3000';
const password = 'Realtime integration passphrase ' + run;
type Actor = { id: string; email: string; cookie: string };
let admin: Client, db: InstanceType<typeof PrismaService>, passwordHash: string;
const servers: Array<{ child: ChildProcess; url: string }> = [];
const sockets = new Set<Socket>();
let owner: Actor,
  manager: Actor,
  staff: Actor,
  member: Actor,
  first: Actor,
  second: Actor,
  foreign: Actor;
let organizationId: string, otherOrganizationId: string;
let sequence = 0;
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
async function person(verified = true) {
  const email = 'realtime-' + run + '-' + ++sequence + '@example.test';
  const user = await db.user.create({
    data: {
      email,
      name: 'Realtime test account',
      passwordHash,
      emailVerifiedAt: verified ? new Date() : null,
    },
  });
  const response = await call(undefined, 'post', 'auth/login', { email, password }).expect(200);
  return {
    id: user.id,
    email,
    cookie: (response.headers['set-cookie'] as unknown as string[])[0]!.split(';')[0]!,
  };
}
async function event(
  organization = organizationId,
  status: 'PUBLISHED' | 'DRAFT' = 'PUBLISHED',
  visibility: 'PUBLIC' | 'PRIVATE' = 'PUBLIC',
) {
  return db.event.create({
    data: {
      approvalStatus: 'APPROVED', // Previously reviewed isolated fixture; normal API creations remain unapproved.

      organizationId: organization,
      title: 'Realtime event',
      slug: 'realtime-' + randomUUID(),
      status,
      visibility,
      startsAt: new Date(Date.now() + 7 * 86400000),
      endsAt: new Date(Date.now() + 8 * 86400000),
    },
  });
}
async function register(actor: Actor, eventId: string) {
  const row = await db.registration.create({
    data: {
      eventId,
      userId: actor.id,
      attendeeEmail: actor.email,
      attendeeName: 'Realtime participant',
    },
  });
  const ticket = await db.ticket.create({
    data: {
      registrationId: row.id,
      credential: randomUUID(),
      tokenHash: randomUUID().replaceAll('-', '') + randomUUID().replaceAll('-', ''),
    },
  });
  return { row, ticket };
}
async function poll(eventId: string, multiple = false, actor = owner) {
  const response = await call(actor, 'post', 'engagement/events/' + eventId + '/polls', {
    question: 'Real poll ' + ++sequence,
    options: ['First option', 'Second option', 'Third option'],
    multiple,
  }).expect(201);
  return engagementPollSchema.parse(response.body);
}
function socket(actor?: Actor, extra: Record<string, string> = {}, server = 1) {
  const client = io(servers[server]!.url + '/engagement', {
    autoConnect: false,
    forceNew: true,
    reconnection: false,
    transports: ['websocket'],
    extraHeaders: { Origin: origin, ...(actor ? { Cookie: actor.cookie } : {}), ...extra },
  });
  sockets.add(client);
  return client;
}
function once<T>(
  client: Socket,
  name: string,
  check: (value: T) => boolean = () => true,
  timeout = 10000,
): Promise<T> {
  return new Promise((done, reject) => {
    const listener = (value: T) => {
      if (!check(value)) return;
      clearTimeout(timer);
      client.off(name, listener);
      done(value);
    };
    const timer = setTimeout(() => {
      client.off(name, listener);
      reject(Error('Missing realtime event: ' + name));
    }, timeout);
    client.on(name, listener);
  });
}
function state(client: Socket, predicate: (packet: EngagementState) => boolean) {
  return once<unknown>(client, 'room:state', (value) => {
    const result = engagementStateSchema.safeParse(value);
    return result.success && predicate(result.data);
  }).then((value) => engagementStateSchema.parse(value));
}
async function room(
  actor: Actor,
  eventId: string,
  view: EngagementView = 'participant',
  protocol = 2,
  server = 1,
) {
  const client = socket(actor, {}, server);
  const initial = state(
    client,
    (packet) => packet.complete && packet.eventId === eventId && packet.view === view,
  );
  client.on('connect', () => client.emit('room:join', { eventId, view, protocol }));
  client.connect();
  return { client, initial: await initial };
}
async function start() {
  const child = fork(resolve('test/integration-server.mjs'), [], {
    env: process.env,
    execArgv: [],
    silent: true,
  });
  child.stdout?.resume();
  child.stderr?.resume();
  const url = await new Promise<string>((done, reject) => {
    const timer = setTimeout(() => reject(Error('Isolated realtime API startup timeout')), 60000);
    child.once('message', (message: unknown) => {
      clearTimeout(timer);
      if (
        message &&
        typeof message === 'object' &&
        'port' in message &&
        typeof message.port === 'number'
      )
        done('http://127.0.0.1:' + message.port);
      else reject(Error('Invalid owned API readiness'));
    });
    child.once('exit', () => {
      clearTimeout(timer);
      reject(Error('Owned realtime API exited'));
    });
  });
  servers.push({ child, url });
}
describe('authorized realtime engagement across two API processes and real PostgreSQL/Redis', () => {
  beforeAll(async () => {
    config({ path: resolve('../../.env'), quiet: true });
    const url = new URL(process.env.DATABASE_URL!);
    if (process.env.NODE_ENV === 'production' || !['127.0.0.1', 'localhost'].includes(url.hostname))
      throw Error('Local isolated database required');
    if (!/^ventro_org_it_[a-f0-9]{32}$/.test(databaseName))
      throw Error('Invalid owned database name');
    admin = new Client({ connectionString: url.href });
    await admin.connect();
    await admin.query('CREATE DATABASE "' + databaseName + '"');
    url.pathname = '/' + databaseName;
    Object.assign(process.env, {
      DATABASE_URL: url.href,
      NODE_ENV: 'test',
      AUTH_APP_URL: origin,
      WEB_ORIGINS: origin,
      AUTH_RATE_NAMESPACE: 'realtime-it-' + run,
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
    db = new PrismaService(new ConfigService(validateEnvironment(process.env)) as never);
    passwordHash = await hash(password, {
      type: argon2id,
      memoryCost: 65536,
      timeCost: 2,
      parallelism: 1,
    });
    await start();
    await start();
    owner = await person();
    manager = await person();
    staff = await person();
    member = await person();
    first = await person();
    second = await person();
    foreign = await person();
    const organization = await db.organization.create({
      data: {
        approvalStatus: 'APPROVED', // Previously reviewed isolated fixture; normal API creations remain unapproved.
        name: 'Realtime fixture',
        slug: 'realtime-' + run,
      },
    });
    organizationId = organization.id;
    for (const [actor, role] of [
      [owner, 'OWNER'],
      [manager, 'EVENT_MANAGER'],
      [staff, 'CHECK_IN_STAFF'],
      [member, 'PARTICIPANT'],
    ] as const)
      await db.organizationMember.create({ data: { organizationId, userId: actor.id, role } });
    otherOrganizationId = (
      await db.organization.create({
        data: {
          approvalStatus: 'APPROVED', // Previously reviewed isolated fixture; normal API creations remain unapproved.

          name: 'Other realtime fixture',
          slug: 'realtime-other-' + run,
          members: { create: { userId: foreign.id, role: 'OWNER' } },
        },
      })
    ).id;
  }, 120000);
  afterEach(() => {
    for (const client of sockets) {
      client.removeAllListeners();
      client.disconnect();
    }
    sockets.clear();
  });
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
    if (admin) {
      await admin.query('DROP DATABASE IF EXISTS "' + databaseName + '" WITH (FORCE)');
      await admin.end();
    }
  }, 45000);
  it('authenticates before namespace connection and rejects missing, forged, expired, unverified and bad-origin sessions', async () => {
    const forged = { ...owner, cookie: owner.cookie.split('=')[0] + '=' + '0'.repeat(64) };
    const unverified = await person(false),
      expired = await person();
    await db.session.updateMany({
      where: { userId: expired.id },
      data: { expiresAt: new Date(Date.now() - 1000) },
    });
    for (const [actor, headers] of [
      [undefined, {}],
      [forged, {}],
      [unverified, {}],
      [expired, {}],
      [owner, { Origin: 'https://evil.example' }],
    ] as const) {
      const client = socket(actor, headers);
      const denied = once<Error & { data?: { retryable: boolean } }>(client, 'connect_error');
      client.connect();
      expect((await denied).data?.retryable).toBe(false);
      expect(client.connected).toBe(false);
    }
  });
  it('isolates rooms, requires event registration for participant members and restricts manager/presenter views', async () => {
    const row = await event();
    await register(first, row.id);
    const allowed = await room(first, row.id);
    expect(allowed.initial.eventId).toBe(row.id);
    await room(staff, row.id);
    for (const [actor, view] of [
      [foreign, 'participant'],
      [member, 'participant'],
      [first, 'organizer'],
      [staff, 'presenter'],
    ] as const) {
      const denied = socket(actor);
      const refusal = once<{ code: string }>(denied, 'room:error');
      denied.on('connect', () => denied.emit('room:join', { eventId: row.id, view, protocol: 2 }));
      denied.connect();
      expect((await refusal).code).toBe('ROOM_UNAVAILABLE');
    }
    const privateEvent = await event(organizationId, 'PUBLISHED', 'PRIVATE');
    await call(owner, 'get', 'engagement/rooms/' + privateEvent.slug + '?view=presenter').expect(
      200,
    );
    await call(foreign, 'get', 'engagement/rooms/' + privateEvent.slug + '?view=presenter').expect(
      404,
    );
    const draft = await event(organizationId, 'DRAFT');
    await room(owner, draft.id, 'organizer');
    await call(first, 'get', 'engagement/events/' + draft.id + '/state').expect(404);
    const otherEvent = await event(otherOrganizationId);
    await call(owner, 'get', 'engagement/events/' + otherEvent.id + '/state?view=organizer').expect(
      404,
    );
    await call(owner, 'post', 'engagement/events/' + otherEvent.id + '/polls', {
      question: 'Forbidden',
      options: ['A', 'B'],
      multiple: false,
    }).expect(404);
  });
  it('keeps drafts private and publishes REST votes to participant and presenter clients on the other API process', async () => {
    const row = await event();
    await register(first, row.id);
    await register(second, row.id);
    const draft = await poll(row.id);
    const live = await poll(row.id);
    await call(owner, 'post', 'engagement/polls/' + live.id + '/launch').expect(200);
    const a = await room(first, row.id),
      b = await room(second, row.id),
      presenter = await room(owner, row.id, 'presenter');
    expect(JSON.stringify(a.initial)).not.toContain(draft.question);
    expect(presenter.initial.polls.some((item) => item.id === draft.id)).toBe(true);
    const wait = (client: Socket) =>
      state(client, (packet) =>
        packet.polls.some((item) => item.id === live.id && item.options[0]?.votes === 1),
      );
    const notifications = [wait(a.client), wait(b.client), wait(presenter.client)];
    await call(first, 'post', 'engagement/polls/' + live.id + '/vote', {
      optionIds: [live.options[0]!.id],
    }).expect(200);
    const [aResult, bResult, presentResult] = await Promise.all(notifications);
    expect(aResult!.polls[0]!.votedOptionIds).toEqual([live.options[0]!.id]);
    expect(bResult!.polls[0]!.votedOptionIds).toEqual([]);
    expect(presentResult!.polls[0]!.votedOptionIds).toEqual([]);
    expect(JSON.stringify(bResult)).not.toContain(first.email);
    expect(JSON.stringify(bResult)).not.toContain(first.id);
  });
  it('serializes simultaneous REST/socket votes and rejects duplicate or invalid choices without extra rows', async () => {
    const row = await event();
    await register(first, row.id);
    await register(second, row.id);
    const current = await poll(row.id);
    await call(owner, 'post', 'engagement/polls/' + current.id + '/launch').expect(200);
    const a = await room(first, row.id),
      b = await room(second, row.id);
    const socketResult = new Promise<{ ok: boolean }>((done) =>
      a.client.emit('poll:vote', { pollId: current.id, optionIds: [current.options[0]!.id] }, done),
    );
    const [httpResult, acknowledgement] = await Promise.all([
      call(first, 'post', 'engagement/polls/' + current.id + '/vote', {
        optionIds: [current.options[1]!.id],
      }),
      socketResult,
    ]);
    expect(Number(httpResult.status === 200) + Number(acknowledgement.ok)).toBe(1);
    expect([200, 409]).toContain(httpResult.status);
    expect(await db.pollVote.count({ where: { pollId: current.id, userId: first.id } })).toBe(1);
    for (const choices of [
      [],
      [current.options[0]!.id, current.options[0]!.id],
      [randomUUID()],
      current.options.map((item) => item.id),
    ])
      await call(second, 'post', 'engagement/polls/' + current.id + '/vote', {
        optionIds: choices,
      }).expect(400);
    const closed = state(b.client, (packet) =>
      packet.closedPolls.some((item) => item.id === current.id),
    );
    await call(owner, 'post', 'engagement/polls/' + current.id + '/close').expect(200);
    await closed;
    await call(second, 'post', 'engagement/polls/' + current.id + '/vote', {
      optionIds: [current.options[0]!.id],
    }).expect(409);
    expect(await db.pollVote.count({ where: { pollId: current.id } })).toBe(1);
  });
  it('counts multiple choices from several simultaneous clients consistently', async () => {
    const row = await event();
    const actors = [first, second, await person(), await person(), await person()];
    await Promise.all(actors.map((actor) => register(actor, row.id)));
    const current = await poll(row.id, true);
    await call(owner, 'post', 'engagement/polls/' + current.id + '/launch').expect(200);
    const observer = await room(owner, row.id, 'presenter');
    const final = state(observer.client, (packet) =>
      packet.polls.some(
        (item) =>
          item.id === current.id &&
          item.options[0]?.votes === actors.length &&
          item.options[1]?.votes === actors.length,
      ),
    );
    const responses = await Promise.all(
      actors.map((actor, index) =>
        call(
          actor,
          'post',
          'engagement/polls/' + current.id + '/vote',
          { optionIds: current.options.slice(0, 2).map((item) => item.id) },
          index % 2,
        ),
      ),
    );
    expect(responses.every((response) => response.status === 200)).toBe(true);
    await final;
    expect(await db.pollVote.count({ where: { pollId: current.id } })).toBe(10);
  });
  it('broadcasts HTTP questions, unique upvotes and moderation while preventing hidden content and cross-event actions', async () => {
    const row = await event();
    await register(first, row.id);
    await register(second, row.id);
    const a = await room(first, row.id),
      b = await room(second, row.id),
      manage = await room(manager, row.id, 'organizer');
    const text = 'Real question ' + randomUUID();
    const newQuestion = state(b.client, (packet) =>
      packet.questions.some((item) => item.content === text),
    );
    const response = await call(first, 'post', 'engagement/events/' + row.id + '/questions', {
      content: text,
    }).expect(201);
    const id = response.body.id as string;
    await newQuestion;
    const voted = state(a.client, (packet) =>
      packet.questions.some((item) => item.id === id && item.votes === 1),
    );
    await call(second, 'post', 'engagement/questions/' + id + '/upvote').expect(200);
    await voted;
    await call(second, 'post', 'engagement/questions/' + id + '/upvote').expect(409);
    const hide = state(a.client, (packet) => packet.hiddenQuestions.some((item) => item.id === id));
    const adminHide = state(manage.client, (packet) =>
      packet.questions.some((item) => item.id === id && item.hidden),
    );
    await call(owner, 'post', 'engagement/questions/' + id + '/hide').expect(200);
    expect((await hide).questions).toEqual([]);
    await adminHide;
    expect(
      JSON.stringify(
        (await call(first, 'get', 'engagement/events/' + row.id + '/state').expect(200)).body,
      ),
    ).not.toContain(text);
    await call(first, 'post', 'engagement/questions/' + id + '/upvote').expect(404);
    const approved = state(b.client, (packet) =>
      packet.questions.some((item) => item.id === id && item.hasVoted && !item.hidden),
    );
    await call(manager, 'post', 'engagement/questions/' + id + '/approve').expect(200);
    await approved;
    const answered = state(a.client, (packet) =>
      packet.questions.some((item) => item.id === id && Boolean(item.answeredAt)),
    );
    await call(owner, 'post', 'engagement/questions/' + id + '/answer').expect(200);
    await answered;
    await call(foreign, 'post', 'engagement/questions/' + id + '/hide').expect(404);
    const mismatch = once<{ code: string }>(b.client, 'action:error');
    b.client.emit('question:upvote', { questionId: id, eventId: randomUUID() });
    expect((await mismatch).code).toBe('ACTION_REJECTED');
    expect(await db.questionVote.count({ where: { questionId: id } })).toBe(1);
  });
  it('reconstructs missed state on rejoin and retains the existing legacy result event contract', async () => {
    const row = await event();
    await register(first, row.id);
    await register(second, row.id);
    const current = await poll(row.id);
    await call(owner, 'post', 'engagement/polls/' + current.id + '/launch').expect(200);
    const a = await room(first, row.id),
      legacy = await room(second, row.id, 'participant', 1);
    const legacyResult = once<{ id: string; options: { votes: number }[] }>(
      legacy.client,
      'poll:results',
      (value) => value.id === current.id && value.options[0]?.votes === 1,
    );
    await call(first, 'post', 'engagement/polls/' + current.id + '/vote', {
      optionIds: [current.options[0]!.id],
    }).expect(200);
    await legacyResult;
    a.client.disconnect();
    await call(owner, 'post', 'engagement/polls/' + current.id + '/close').expect(200);
    const recovered = state(
      a.client,
      (packet) => packet.complete && packet.closedPolls.some((item) => item.id === current.id),
    );
    a.client.connect();
    await recovered;
  });
  it('stops an existing room receiving new data after logout or ticket revocation', async () => {
    const row = await event();
    const user = await person();
    const enrolled = await register(user, row.id);
    const joined = await room(user, row.id);
    const disconnected = once<string>(joined.client, 'disconnect');
    await call(
      owner,
      'post',
      'organizations/' + organizationId + '/tickets/' + enrolled.ticket.id + '/revoke',
    ).expect(200);
    await call(owner, 'post', 'engagement/events/' + row.id + '/questions', {
      content: 'Revoked participants must not receive this',
    }).expect(201);
    await disconnected;
    const loggedOut = await room(staff, row.id);
    const stopped = once<string>(loggedOut.client, 'disconnect');
    await call(staff, 'post', 'auth/logout').expect(204);
    await call(owner, 'post', 'engagement/events/' + row.id + '/questions', {
      content: 'Logged-out staff must not receive this',
    }).expect(201);
    await stopped;
  });
  it('supports same-origin polling and rejects bad origins, malformed joins and oversized frames', async () => {
    const row = await event();
    await register(first, row.id);
    const polling = io(servers[1]!.url + '/engagement', {
      autoConnect: false,
      forceNew: true,
      reconnection: false,
      transports: ['polling'],
      extraHeaders: { Cookie: first.cookie, Referer: origin + '/en/events/test/live' },
    });
    sockets.add(polling);
    const joined = state(polling, (packet) => packet.complete && packet.eventId === row.id);
    polling.on('connect', () => polling.emit('room:join', { eventId: row.id, protocol: 2 }));
    polling.connect();
    await joined;
    const badOrigin = socket(owner, { Origin: 'https://evil.example', Referer: origin + '/' });
    const rejected = once<Error>(badOrigin, 'connect_error');
    badOrigin.connect();
    await rejected;
    const malformed = socket(first);
    const error = once<{ code: string }>(malformed, 'room:error');
    malformed.on('connect', () => malformed.emit('room:join', { eventId: 'not-an-id' }));
    malformed.connect();
    expect((await error).code).toBe('INVALID_REQUEST');
    const large = await room(first, row.id);
    const disconnected = once<string>(large.client, 'disconnect');
    large.client.emit('question:submit', { eventId: row.id, content: 'x'.repeat(20000) });
    await disconnected;
    expect(await db.question.count({ where: { eventId: row.id } })).toBe(0);
    await call(owner, 'get', 'engagement/events/' + row.id + '/state?view=organizer').expect(200);
  });
  it('revokes an existing manager projection even when the user retains participant access', async () => {
    const row = await event();
    const actor = await person();
    await register(actor, row.id);
    await db.organizationMember.create({
      data: { organizationId, userId: actor.id, role: 'EVENT_MANAGER' },
    });
    const joined = await room(actor, row.id, 'organizer');
    const received: unknown[] = [];
    joined.client.on('room:state', (packet) => received.push(packet));
    const stopped = once<string>(joined.client, 'disconnect');
    await db.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT "id" FROM "Organization" WHERE "id" = ${organizationId}::uuid FOR UPDATE`;
      await tx.organizationMember.update({
        where: { organizationId_userId: { organizationId, userId: actor.id } },
        data: { role: 'PARTICIPANT' },
      });
    });
    const secret = await poll(row.id);
    await stopped;
    expect(JSON.stringify(received)).not.toContain(secret.question);
    await call(actor, 'get', 'engagement/events/' + row.id + '/state').expect(200);
    await call(actor, 'get', 'engagement/events/' + row.id + '/state?view=organizer').expect(404);
  });
  it('validates poll drafts and includes older owned events without accepting cross-tenant options', async () => {
    const row = await event(organizationId, 'DRAFT');
    for (const body of [
      { question: ' ', options: ['A', 'B'], multiple: false },
      { question: 'Invalid', options: ['A', 'a'], multiple: false },
      { question: 'Invalid', options: ['A', ' '], multiple: false },
      {
        question: 'Invalid',
        options: Array.from({ length: 21 }, (_, index) => String(index)),
        multiple: false,
      },
    ])
      await call(owner, 'post', 'engagement/events/' + row.id + '/polls', body).expect(400);
    const draft = await poll(row.id);
    await call(owner, 'post', 'engagement/polls/' + draft.id + '/launch').expect(409);
    await db.event.createMany({
      data: Array.from({ length: 25 }, (_, index) => ({
        organizationId,
        title: 'Older selection ' + index,
        slug: 'option-' + randomUUID(),
        status: 'DRAFT' as const,
      })),
    });
    const options = await call(
      owner,
      'get',
      'engagement/organizations/' + organizationId + '/events',
    ).expect(200);
    expect(options.body.items.length).toBeGreaterThan(25);
    expect(options.body.items.some((item: { id: string }) => item.id === row.id)).toBe(true);
    await call(foreign, 'get', 'engagement/organizations/' + organizationId + '/events').expect(
      403,
    );
  });
  it('enforces socket write budgets in Redis and sends only non-sensitive invalidation IDs', async () => {
    const row = await event();
    await register(first, row.id);
    const joined = await room(first, row.id);
    const redis = new Redis(process.env.REDIS_URL!, { maxRetriesPerRequest: 1 });
    const subscriber = redis.duplicate();
    const channel =
      process.env.AUTH_RATE_NAMESPACE +
      ':engagement:' +
      (new URL(process.env.REDIS_URL!).pathname || '/0');
    const packets: string[] = [];
    subscriber.on('message', (_channel, value) => packets.push(value));
    const key =
      process.env.AUTH_RATE_NAMESPACE +
      ':engagement:write:' +
      privateIdentifier(process.env.AUTH_SECRET!, first.id);
    try {
      await subscriber.subscribe(channel);
      await redis.set(key, '90', 'EX', 60);
      const blocked = once<{ code: string }>(joined.client, 'action:error');
      joined.client.emit('question:submit', { eventId: row.id, content: 'Rate-limited question' });
      await blocked;
      expect(await db.question.count({ where: { eventId: row.id } })).toBe(0);
      await redis.del(key);
      const sent = new Promise<void>((done) => subscriber.once('message', () => done()));
      await call(first, 'post', 'engagement/events/' + row.id + '/questions', {
        content: 'Private text not for Redis transport',
      }).expect(201);
      await sent;
      expect(packets.length).toBeGreaterThan(0);
      for (const packet of packets) {
        expect(JSON.stringify(Object.keys(JSON.parse(packet)).sort())).toBe(
          JSON.stringify(['eventId', 'id', 'kind', 'source']),
        );
        expect(packet).not.toContain(first.cookie);
        expect(packet).not.toContain(first.email);
        expect(packet).not.toContain('Private text');
      }
    } finally {
      await redis.del(key);
      subscriber.disconnect();
      redis.disconnect();
    }
  });
});

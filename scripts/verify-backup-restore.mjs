// Local recovery rehearsal, using only two newly-created disposable databases.
// Requires PostgreSQL 17 pg_dump/pg_restore binaries; never operates on live data.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { randomUUID, createHash } from 'node:crypto';
import { fork, execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync, openSync, closeSync } from 'node:fs';
import { resolve, join } from 'node:path';

const req = createRequire(resolve('apps/api/package.json'));
req('reflect-metadata');
const { Client } = req('pg');
const { ConfigService } = req('@nestjs/config');
const { PrismaService } = req('./dist/database/prisma.service.js');
const { validateEnvironment } = req('./dist/config/environment.js');
const { randomToken, tokenHash, encryptPayload, decryptPayload } = req('./dist/auth/crypto.js');
const base = { ...req('dotenv').parse(readFileSync('.env')), ...process.env };
const adminUrl = new URL(base.DATABASE_URL);
if (base.NODE_ENV === 'production' || !['localhost', '127.0.0.1'].includes(adminUrl.hostname))
  throw Error('Recovery rehearsal requires a local nonproduction database');
if (!process.env.PG_TOOLS_DIR)
  throw Error('Set PG_TOOLS_DIR to a verified PostgreSQL 17 client directory');
const tools = resolve(process.env.PG_TOOLS_DIR);
const executable = (name) => join(tools, name + (process.platform === 'win32' ? '.exe' : ''));
for (const name of ['pg_dump', 'pg_restore'])
  assert.match(
    execFileSync(executable(name), ['--version'], { encoding: 'utf8', windowsHide: true }),
    /PostgreSQL\) 17\./,
  );
const directory = resolve('.local/phase12/restore');
mkdirSync(directory, { recursive: true });
const names = Array.from(
  { length: 2 },
  () => 'ventro_phase2_it_' + randomUUID().replaceAll('-', ''),
);
const created = [];
const admin = new Client({ connectionString: adminUrl.href });
const clients = [];
let api;
const startedAt = Date.now();
const secret = base.AUTH_SECRET;
function connection(name) {
  assert(names.includes(name) && /^ventro_phase2_it_[a-f0-9]{32}$/.test(name));
  const url = new URL(adminUrl);
  url.pathname = '/' + name;
  return url.href;
}
function envFor(name) {
  return {
    ...base,
    DATABASE_URL: connection(name),
    NODE_ENV: 'test',
    LOG_LEVEL: 'warn',
    SWAGGER_ENABLED: 'false',
    AUTH_APP_URL: 'http://127.0.0.1:3000',
    WEB_ORIGINS: 'http://127.0.0.1:3000',
    AUTH_RATE_NAMESPACE: 'restore-' + randomUUID().slice(0, 8),
  };
}
async function startApi(name) {
  const log = openSync(join(directory, 'api.log'), 'a');
  api = fork(resolve('apps/api/test/integration-server.mjs'), [], {
    env: envFor(name),
    execArgv: [],
    stdio: ['ignore', log, log, 'ipc'],
    windowsHide: true,
  });
  closeSync(log);
  return await new Promise((done, reject) => {
    const timer = setTimeout(() => reject(Error('Restored API startup timeout')), 60000);
    api.once('message', (message) => {
      clearTimeout(timer);
      done('http://127.0.0.1:' + message.port + '/api/v1/');
    });
    api.once('exit', () => {
      clearTimeout(timer);
      reject(Error('Recovery API exited before readiness'));
    });
  });
}
async function stopApi() {
  const child = api;
  api = undefined;
  if (!child || child.exitCode !== null) return;
  await new Promise((done) => {
    const timer = setTimeout(() => {
      child.kill();
      done();
    }, 10000);
    child.once('exit', () => {
      clearTimeout(timer);
      done();
    });
    if (child.connected) child.send('stop');
    else child.kill();
  });
}
async function call(origin, path, token, method = 'GET', body) {
  return fetch(new URL(path, origin), {
    method,
    signal: AbortSignal.timeout(15000),
    headers: {
      Origin: 'http://127.0.0.1:3000',
      'X-Ventro-CSRF': '1',
      'Content-Type': 'application/json',
      ...(token ? { Cookie: 'ventro_session=' + token } : {}),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}
async function snapshot(name) {
  const client = new Client({ connectionString: connection(name) });
  await client.connect();
  try {
    await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
    await client.query('SET LOCAL statement_timeout=2000');
    const tables = (
      await client.query(
        "SELECT tablename FROM pg_tables WHERE schemaname='public' ORDER BY tablename",
      )
    ).rows;
    const rows = [];
    for (const { tablename } of tables)
      rows.push({
        table: tablename,
        ...(
          await client.query(
            "SELECT count(*)::int AS count, md5(coalesce(string_agg(md5(to_jsonb(t)::text),'' ORDER BY md5(to_jsonb(t)::text)),'')) AS digest FROM \"" +
              tablename.replaceAll('"', '""') +
              '" t',
          )
        ).rows[0],
      });
    const indexes = (
      await client.query(
        "SELECT indexname, indexdef FROM pg_indexes WHERE schemaname='public' ORDER BY indexname",
      )
    ).rows;
    const constraints = (
      await client.query(
        "SELECT c.conname, t.relname, pg_get_constraintdef(c.oid) AS definition FROM pg_constraint c JOIN pg_class t ON t.oid=c.conrelid JOIN pg_namespace n ON n.oid=t.relnamespace WHERE n.nspname='public' ORDER BY t.relname,c.conname",
      )
    ).rows;
    // pg_dump 17.12 rewrites these varchar-array casts when restoring on 17.11.
    // Accept only the two exact equivalent forms, never arbitrary SQL differences.
    const localeChecks = new Set([
      "CHECK (((locale)::text = ANY ((ARRAY['en'::character varying, 'ar'::character varying])::text[])))",
      "CHECK (((locale)::text = ANY (ARRAY[('en'::character varying)::text, ('ar'::character varying)::text])))",
    ]);
    for (const row of constraints)
      if (['User_locale', 'Organization_locale_check'].includes(row.conname)) {
        assert(localeChecks.has(row.definition), 'Unexpected locale constraint definition');
        row.definition = 'CHECK locale = ANY exact [en, ar] varchar/text array';
      }
    const migrations = (
      await client.query(
        'SELECT migration_name, checksum FROM "_prisma_migrations" WHERE finished_at IS NOT NULL ORDER BY migration_name',
      )
    ).rows;
    await client.query('COMMIT');
    return { rows, indexes, constraints, migrations };
  } finally {
    await client.end();
  }
}
try {
  await admin.connect();
  for (const name of names) {
    await admin.query('CREATE DATABASE "' + name + '"');
    created.push(name);
  }
  execFileSync(process.execPath, [req.resolve('prisma/build/index.js'), 'migrate', 'deploy'], {
    cwd: resolve('apps/api'),
    env: envFor(names[0]),
    stdio: 'pipe',
    timeout: 90000,
    windowsHide: true,
  });
  const db = new PrismaService(new ConfigService(validateEnvironment(envFor(names[0]))));
  clients.push(db);
  const people = [];
  const tokens = [];
  const passwordHash = await req('argon2').hash(randomToken(), { type: req('argon2').argon2id });
  for (const role of ['owner', 'participant', 'outsider']) {
    const user = await db.user.create({
      data: {
        name: 'Recovery fixture ' + role,
        email: randomUUID() + '@example.test',
        passwordHash,
        emailVerifiedAt: new Date(),
      },
    });
    const token = randomToken();
    tokens.push(token);
    people.push(user);
    await db.session.create({
      data: {
        userId: user.id,
        tokenHash: tokenHash(token),
        credentialVersion: 1,
        expiresAt: new Date(Date.now() + 3600000),
        absoluteExpiresAt: new Date(Date.now() + 7200000),
      },
    });
  }
  const org = await db.organization.create({
    data: {
      name: 'Synthetic restore rehearsal',
      slug: 'restore-' + randomUUID(),
      members: { create: { userId: people[0].id, role: 'OWNER' } },
    },
  });
  const event = await db.event.create({
    data: {
      organizationId: org.id,
      title: 'Synthetic recovery event',
      slug: 'restore-' + randomUUID(),
      status: 'PUBLISHED',
      visibility: 'PUBLIC',
      startsAt: new Date(Date.now() - 7200000),
      endsAt: new Date(Date.now() - 3600000),
    },
  });
  const registration = await db.registration.create({
    data: {
      eventId: event.id,
      userId: people[1].id,
      attendeeName: people[1].name,
      attendeeEmail: people[1].email,
    },
  });
  const ticket = await db.ticket.create({
    data: {
      registrationId: registration.id,
      tokenHash: tokenHash(randomToken()),
      credential: randomUUID(),
    },
  });
  await db.checkIn.create({
    data: { ticketId: ticket.id, eventId: event.id, checkedInById: people[0].id },
  });
  const guestToken = randomToken();
  const guest = await db.registration.create({
    data: {
      eventId: event.id,
      attendeeName: 'Synthetic guest',
      attendeeEmail: randomUUID() + '@example.test',
    },
  });
  const guestTicket = await db.ticket.create({
    data: {
      registrationId: guest.id,
      tokenHash: tokenHash(randomToken()),
      credential: randomUUID(),
      guestAccessHash: tokenHash(guestToken),
      guestAccessExpiresAt: new Date(Date.now() + 3600000),
      guestAccessEncrypted: encryptPayload(secret, { token: guestToken }),
    },
  });
  let origin = await startApi(names[0]);
  const resource = 'organizations/' + org.id + '/events/' + event.id;
  let response = await call(origin, resource + '/certificate-templates', tokens[0], 'POST', {
    name: 'Recovery fixture certificate',
    body: 'Synthetic local recovery rehearsal.',
    learningHours: 2,
    requiresEventCheckIn: true,
    requiredSessionIds: [],
  });
  assert.equal(response.status, 201);
  const template = await response.json();
  response = await call(
    origin,
    resource + '/certificate-templates/' + template.id + '/issue',
    tokens[0],
    'POST',
    {},
  );
  assert.equal(response.status, 200);
  let certificate;
  for (let attempt = 0; attempt < 60; attempt++) {
    certificate = await db.certificate.findFirst({
      where: { registrationId: registration.id, status: 'GENERATED' },
    });
    if (certificate) break;
    await new Promise((done) => setTimeout(done, 500));
  }
  assert(
    certificate?.pdfData?.length,
    'Real certificate worker must generate the eligible fixture PDF',
  );
  response = await call(origin, 'certificates/me/passport', tokens[1]);
  assert.equal(response.status, 200);
  const passport = await response.json();
  await stopApi();
  await db.$disconnect();
  clients.splice(clients.indexOf(db), 1);
  const before = await snapshot(names[0]);
  const dump = join(directory, 'synthetic-fixtures.dump');
  const pgEnv = {
    ...process.env,
    PGHOST: adminUrl.hostname,
    PGPORT: adminUrl.port || '5432',
    PGUSER: decodeURIComponent(adminUrl.username),
    PGPASSWORD: decodeURIComponent(adminUrl.password),
  };
  const backupStart = Date.now();
  execFileSync(
    executable('pg_dump'),
    ['--format=custom', '--no-owner', '--no-acl', '--file', dump],
    {
      env: { ...pgEnv, PGDATABASE: names[0] },
      stdio: 'pipe',
      timeout: 120000,
      windowsHide: true,
    },
  );
  const backupMs = Date.now() - backupStart,
    restoreStart = Date.now();
  execFileSync(
    executable('pg_restore'),
    ['--exit-on-error', '--no-owner', '--no-acl', '--dbname', names[1], dump],
    {
      env: { ...pgEnv, PGDATABASE: names[1] },
      stdio: 'pipe',
      timeout: 120000,
      windowsHide: true,
    },
  );
  const restoreMs = Date.now() - restoreStart;
  const after = await snapshot(names[1]);
  assert.deepEqual(after, before);
  const restored = new PrismaService(new ConfigService(validateEnvironment(envFor(names[1]))));
  clients.push(restored);
  const recoveredTicket = await restored.ticket.findUniqueOrThrow({
    where: { id: guestTicket.id },
  });
  assert.deepEqual(decryptPayload(secret, recoveredTicket.guestAccessEncrypted), {
    token: guestToken,
  });
  assert.throws(() => decryptPayload(randomToken(), recoveredTicket.guestAccessEncrypted));
  origin = await startApi(names[1]);
  const checks = [];
  async function status(path, token, expected, method = 'GET', body) {
    const result = await call(origin, path, token, method, body);
    assert.equal(result.status, expected, path);
    checks.push({ path: path.replaceAll(guestToken, '[redacted]'), expected });
    return result;
  }
  await status('auth/session', tokens[1], 200);
  await status('organizations/' + org.id, tokens[0], 200);
  await status('organizations/' + org.id, tokens[2], 403);
  await status(resource + '/check-in/scan', tokens[0], 409, 'POST', {
    credential: ticket.credential,
  });
  await status('guest-tickets/' + guestTicket.id + '?token=' + guestToken, undefined, 200);
  response = await status('certificates/' + certificate.id + '/download', tokens[1], 200);
  assert.deepEqual(Buffer.from(await response.arrayBuffer()), Buffer.from(certificate.pdfData));
  await status('certificates/' + certificate.id + '/download', tokens[2], 404);
  await status('certificates/verify/' + certificate.verificationId, undefined, 200);
  await status('passports/' + passport.slug, undefined, 404);
  const result = {
    status: 'VERIFIED',
    scope:
      'Isolated synthetic PostgreSQL dump/restore; not a production PITR or full infrastructure recovery',
    tables: before.rows.length,
    migrations: before.migrations.length,
    indexes: before.indexes.length,
    constraints: before.constraints.length,
    backupMs,
    restoreMs,
    totalMs: Date.now() - startedAt,
    dumpSha256: createHash('sha256').update(readFileSync(dump)).digest('hex'),
    rowHashesMatch: true,
    checks,
    encryptedPayloadRecoverableWithOriginalKey: true,
    wrongKeyRejected: true,
    certificateBytesMatch: true,
  };
  writeFileSync(join(directory, 'summary.json'), JSON.stringify(result, null, 2));
  console.log(JSON.stringify(result, null, 2));
} finally {
  await stopApi();
  for (const client of clients) await client.$disconnect();
  for (const name of created) {
    assert(names.includes(name) && /^ventro_phase2_it_[a-f0-9]{32}$/.test(name));
    await admin.query('DROP DATABASE "' + name + '" WITH (FORCE)');
  }
  await admin.end();
  console.log(
    'Only the two owned recovery databases were removed; the existing database was never modified.',
  );
}

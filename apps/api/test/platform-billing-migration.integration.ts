import { randomUUID } from 'node:crypto';
import { readdir, readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { Client } from 'pg';
import { config } from 'dotenv';
import { expect, it } from 'vitest';
import { hash, argon2id } from 'argon2';

it('adds platform/billing tables and moderation without changing any legacy row or column', async () => {
  config({ path: resolve('../../.env'), quiet: true });
  const url = new URL(process.env.DATABASE_URL!),
    database = 'ventro_org_it_' + randomUUID().replaceAll('-', '');
  if (
    process.env.NODE_ENV === 'production' ||
    !['127.0.0.1', 'localhost'].includes(url.hostname) ||
    !/^ventro_org_it_[a-f0-9]{32}$/.test(database)
  )
    throw Error('Owned local migration database required');
  const admin = new Client({ connectionString: url.href });
  let fixture: Client | undefined;
  let created = false;
  const quote = (name: string) => '"' + name.replaceAll('"', '""') + '"';
  await admin.connect();
  try {
    await admin.query('CREATE DATABASE ' + quote(database));
    created = true;
    url.pathname = '/' + database;
    fixture = new Client({ connectionString: url.href });
    await fixture.connect();
    const migration = '20261202000000_platform_billing_foundation';
    for (const name of (await readdir('prisma/migrations'))
      .filter((name) => /^\d{14}_/.test(name) && name < migration)
      .sort())
      await fixture.query(await readFile('prisma/migrations/' + name + '/migration.sql', 'utf8'));
    const user = randomUUID(),
      org = randomUUID(),
      event = randomUUID(),
      registration = randomUUID(),
      ticket = randomUUID();
    await fixture.query(
      'INSERT INTO "User" ("id","email","name","passwordHash","updatedAt") VALUES ($1,\'migration@example.test\',\'Legacy user\',$2,NOW())',
      [user, await hash('Legacy migration fixture passphrase', { type: argon2id })],
    );
    await fixture.query(
      'INSERT INTO "Organization" ("id","name","slug","updatedAt") VALUES ($1,\'Legacy organization\',$2,NOW())',
      [org, randomUUID()],
    );
    await fixture.query(
      'INSERT INTO "OrganizationMember" ("organizationId","userId","role") VALUES ($1,$2,\'OWNER\')',
      [org, user],
    );
    await fixture.query(
      'INSERT INTO "Event" ("id","organizationId","slug","status","updatedAt") VALUES ($1,$2,$3,\'PUBLISHED\',NOW())',
      [event, org, randomUUID()],
    );
    await fixture.query(
      'INSERT INTO "Registration" ("id","eventId","userId","attendeeEmail","updatedAt") VALUES ($1,$2,$3,\'migration@example.test\',NOW())',
      [registration, event, user],
    );
    await fixture.query(
      'INSERT INTO "Ticket" ("id","registrationId","tokenHash","credential","updatedAt") VALUES ($1,$2,$3,$4,NOW())',
      [ticket, registration, 'a'.repeat(64), randomUUID()],
    );
    const columns = (
      await fixture.query<{ table_name: string; columns: string[] }>(
        "SELECT table_name, array_agg(column_name::text ORDER BY ordinal_position) AS columns FROM information_schema.columns WHERE table_schema='public' GROUP BY table_name ORDER BY table_name",
      )
    ).rows;
    const digest = async (table: string, names: string[]) =>
      (
        await fixture!.query(
          "SELECT count(*)::int AS count, md5(coalesce(string_agg(md5(to_jsonb(t)::text),'' ORDER BY md5(to_jsonb(t)::text)),'')) AS digest FROM (SELECT " +
            names.map(quote).join(',') +
            ' FROM ' +
            quote(table) +
            ') t',
        )
      ).rows[0];
    const before = [];
    for (const row of columns) before.push(await digest(row.table_name, row.columns));
    await fixture.query(
      await readFile('prisma/migrations/' + migration + '/migration.sql', 'utf8'),
    );
    for (const [index, row] of columns.entries())
      expect(await digest(row.table_name, row.columns), row.table_name).toEqual(before[index]);
    expect(
      (await fixture.query('SELECT "moderationBlockedAt","moderationReason" FROM "Event"')).rows,
    ).toEqual([{ moderationBlockedAt: null, moderationReason: '' }]);
    expect(
      (await fixture.query('SELECT count(*)::int AS count FROM "OrganizationSubscription"')).rows[0]
        .count,
    ).toBe(0);
    await expect(
      fixture.query(
        'INSERT INTO "OrganizationSubscription" ("organizationId","plan","state","updatedAt") VALUES ($1,\'PRO\',\'ACTIVE\',NOW())',
        [org],
      ),
    ).rejects.toThrow();
  } finally {
    await fixture?.end();
    if (created) await admin.query('DROP DATABASE ' + quote(database) + ' WITH (FORCE)');
    await admin.end();
  }
}, 120000);

import { randomUUID } from 'node:crypto';
import { readFile, readdir } from 'node:fs/promises';
import { resolve } from 'node:path';
import { config } from 'dotenv';
import { Client } from 'pg';
import { argon2id, hash } from 'argon2';
import { expect, it } from 'vitest';

it('upgrades the legacy schema without deleting records, changing ticket capabilities or inventing provider acceptance', async () => {
  config({ path: resolve('../../.env'), quiet: true });
  const url = new URL(process.env.DATABASE_URL!);
  if (process.env.NODE_ENV === 'production' || !['localhost', '127.0.0.1'].includes(url.hostname))
    throw Error('Only a local test database is allowed');
  const database = 'ventro_email_upgrade_it_' + randomUUID().replaceAll('-', '');
  if (!/^ventro_email_upgrade_it_[a-f0-9]{32}$/.test(database))
    throw Error('Invalid owned database');
  const admin = new Client({ connectionString: url.href });
  let fixture: Client | undefined;
  let created = false;
  await admin.connect();
  try {
    await admin.query('CREATE DATABASE "' + database + '"');
    created = true;
    url.pathname = '/' + database;
    fixture = new Client({ connectionString: url.href });
    await fixture.connect();
    const migration = '20261125000000_email_delivery_workflow';
    for (const name of (await readdir('prisma/migrations'))
      .filter((name) => name < migration)
      .sort()) {
      if (!/^\d{14}_/.test(name)) continue;
      await fixture.query(await readFile('prisma/migrations/' + name + '/migration.sql', 'utf8'));
    }
    const user = randomUUID(),
      organization = randomUUID(),
      event = randomUUID(),
      registration = randomUUID(),
      ticket = randomUUID();
    const accepted = randomUUID(),
      pending = randomUUID(),
      credential = randomUUID();
    await fixture.query(
      'INSERT INTO "User" ("id", "email", "name", "passwordHash", "locale", "updatedAt") VALUES ($1, $2, $3, $4, $5, NOW())',
      [
        user,
        'upgrade@example.test',
        'Upgrade fixture',
        await hash('Migration test passphrase', { type: argon2id }),
        'ar',
      ],
    );
    await fixture.query(
      'INSERT INTO "Organization" ("id", "name", "slug", "updatedAt") VALUES ($1, $2, $3, NOW())',
      [organization, 'Upgrade fixture', randomUUID()],
    );
    await fixture.query(
      'INSERT INTO "Event" ("id", "organizationId", "slug", "updatedAt") VALUES ($1, $2, $3, NOW())',
      [event, organization, randomUUID()],
    );
    await fixture.query(
      'INSERT INTO "Registration" ("id", "eventId", "userId", "attendeeEmail", "updatedAt") VALUES ($1, $2, $3, $4, NOW())',
      [registration, event, user, 'upgrade@example.test'],
    );
    await fixture.query(
      'INSERT INTO "Ticket" ("id", "registrationId", "credential", "tokenHash", "guestAccessHash", "guestAccessExpiresAt", "updatedAt") VALUES ($1, $2, $3, $4, $5, NOW() + INTERVAL \'30 days\', NOW())',
      [ticket, registration, credential, 'a'.repeat(64), 'b'.repeat(64)],
    );
    await fixture.query(
      'INSERT INTO "EmailOutbox" ("id", "userId", "kind", "encryptedPayload", "status", "expiresAt", "sentAt") VALUES ($1, $2, \'VERIFY_EMAIL\', \'\', \'SENT\', NOW() + INTERVAL \'1 day\', NOW()), ($3, $2, \'VERIFY_EMAIL\', \'legacy-encrypted-fixture\', \'PENDING\', NOW() + INTERVAL \'1 day\', NULL)',
      [accepted, user, pending],
    );
    await fixture.query(
      await readFile('prisma/migrations/' + migration + '/migration.sql', 'utf8'),
    );
    const tickets = await fixture.query(
      'SELECT "credential", "tokenHash", "guestAccessHash", "guestAccessEncrypted" FROM "Ticket"',
    );
    expect(tickets.rows).toEqual([
      {
        credential,
        tokenHash: 'a'.repeat(64),
        guestAccessHash: 'b'.repeat(64),
        guestAccessEncrypted: null,
      },
    ]);
    expect((await fixture.query('SELECT "id", "locale" FROM "Registration"')).rows).toEqual([
      { id: registration, locale: 'ar' },
    ]);
    const deliveries = await fixture.query(
      'SELECT "id", "status", "encryptedPayload", "providerAcceptedAt" FROM "EmailOutbox" ORDER BY "id"',
    );
    expect(deliveries.rows).toHaveLength(2);
    expect(deliveries.rows.find((row) => row.id === accepted)).toMatchObject({
      status: 'SENT',
      providerAcceptedAt: null,
    });
    expect(deliveries.rows.find((row) => row.id === pending)).toMatchObject({
      status: 'PENDING',
      encryptedPayload: 'legacy-encrypted-fixture',
      providerAcceptedAt: null,
    });
    expect((await fixture.query('SELECT COUNT(*)::int AS count FROM "User"')).rows[0].count).toBe(
      1,
    );
    expect(
      (await fixture.query('SELECT COUNT(*)::int AS count FROM "Organization"')).rows[0].count,
    ).toBe(1);
    expect((await fixture.query('SELECT COUNT(*)::int AS count FROM "Event"')).rows[0].count).toBe(
      1,
    );
  } finally {
    await fixture?.end();
    if (created) await admin.query('DROP DATABASE "' + database + '" WITH (FORCE)');
    await admin.end();
  }
});

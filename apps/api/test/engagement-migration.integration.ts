import { randomUUID } from 'node:crypto';
import { readFile, readdir } from 'node:fs/promises';
import { resolve } from 'node:path';
import { config } from 'dotenv';
import { Client } from 'pg';
import { argon2id, hash } from 'argon2';
import { expect, it } from 'vitest';

it('adds engagement revisions while preserving legacy polls, questions and votes', async () => {
  config({ path: resolve('../../.env'), quiet: true });
  const url = new URL(process.env.DATABASE_URL!);
  if (process.env.NODE_ENV === 'production' || !['localhost', '127.0.0.1'].includes(url.hostname))
    throw Error('Local nonproduction database required');
  const database = 'ventro_engagement_upgrade_it_' + randomUUID().replaceAll('-', '');
  if (!/^ventro_engagement_upgrade_it_[a-f0-9]{32}$/.test(database))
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
    const migration = '20261129000000_engagement_revisions';
    for (const name of (await readdir('prisma/migrations'))
      .filter((name) => name < migration)
      .sort()) {
      if (/^\d{14}_/.test(name))
        await fixture.query(await readFile('prisma/migrations/' + name + '/migration.sql', 'utf8'));
    }
    const user = randomUUID(),
      organization = randomUUID(),
      event = randomUUID();
    const poll = randomUUID(),
      option = randomUUID(),
      question = randomUUID();
    await fixture.query(
      'INSERT INTO "User" ("id","email","name","passwordHash","updatedAt") VALUES ($1,$2,\'Migration fixture\',$3,NOW())',
      [
        user,
        'migration@example.test',
        await hash('Migration fixture password', { type: argon2id }),
      ],
    );
    await fixture.query(
      'INSERT INTO "Organization" ("id","name","slug","updatedAt") VALUES ($1,$2,$3,NOW())',
      [organization, 'Migration fixture', randomUUID()],
    );
    await fixture.query(
      'INSERT INTO "Event" ("id","organizationId","slug","updatedAt") VALUES ($1,$2,$3,NOW())',
      [event, organization, randomUUID()],
    );
    await fixture.query(
      'INSERT INTO "Poll" ("id","eventId","question","createdById","status") VALUES ($1,$2,$3,$4,\'LIVE\')',
      [poll, event, 'Legacy poll', user],
    );
    await fixture.query('INSERT INTO "PollOption" ("id","pollId","label") VALUES ($1,$2,$3)', [
      option,
      poll,
      'Legacy choice',
    ]);
    await fixture.query(
      'INSERT INTO "PollVote" ("id","pollId","optionId","userId") VALUES ($1,$2,$3,$4)',
      [randomUUID(), poll, option, user],
    );
    await fixture.query(
      'INSERT INTO "Question" ("id","eventId","userId","content","moderatedAt","answeredAt") VALUES ($1,$2,$3,$4,NOW(),NOW())',
      [question, event, user, 'Legacy hidden answered question'],
    );
    await fixture.query(
      'INSERT INTO "QuestionVote" ("id","questionId","userId") VALUES ($1,$2,$3)',
      [randomUUID(), question, user],
    );
    const tables = [
      'User',
      'Organization',
      'Event',
      'Poll',
      'PollOption',
      'PollVote',
      'Question',
      'QuestionVote',
    ];
    const before = new Map<string, object[]>();
    for (const table of tables)
      before.set(
        table,
        (await fixture.query('SELECT to_jsonb(t) AS row FROM "' + table + '" t ORDER BY "id"'))
          .rows,
      );
    await fixture.query(
      await readFile('prisma/migrations/' + migration + '/migration.sql', 'utf8'),
    );
    for (const table of tables)
      expect(
        (
          await fixture.query(
            "SELECT to_jsonb(t) - 'revision' AS row FROM \"" + table + '" t ORDER BY "id"',
          )
        ).rows,
      ).toEqual(before.get(table));
    for (const table of ['Poll', 'Question']) {
      expect((await fixture.query('SELECT "revision" FROM "' + table + '"')).rows).toEqual([
        { revision: 0 },
      ]);
      await expect(fixture.query('UPDATE "' + table + '" SET "revision"=-1')).rejects.toMatchObject(
        { code: '23514' },
      );
    }
    await expect(
      fixture.query('INSERT INTO "QuestionVote" ("id","questionId","userId") VALUES ($1,$2,$3)', [
        randomUUID(),
        question,
        user,
      ]),
    ).rejects.toMatchObject({ code: '23505' });
  } finally {
    await fixture?.end();
    if (created) await admin.query('DROP DATABASE "' + database + '" WITH (FORCE)');
    await admin.end();
  }
}, 90000);

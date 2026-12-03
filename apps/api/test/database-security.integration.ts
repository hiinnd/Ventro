import { createRequire } from 'node:module';
import { randomUUID, randomBytes } from 'node:crypto';
import { fork, execFileSync, type ChildProcess } from 'node:child_process';
import { resolve } from 'node:path';
import { Client } from 'pg';
import { config } from 'dotenv';
import { ConfigService } from '@nestjs/config';
import { hash, argon2id } from 'argon2';
import request from 'supertest';
import { expect, it } from 'vitest';
const compiled = createRequire(import.meta.url);
const { PrismaService } = compiled(
  '../dist/database/prisma.service.js',
) as typeof import('../dist/database/prisma.service.js');

it('blocks privileged production roles and runs real authenticated operations with a restricted runtime role', async () => {
  config({ path: resolve('../../.env'), quiet: true });
  const url = new URL(process.env.DATABASE_URL!),
    run = randomUUID().replaceAll('-', '');
  const database = 'ventro_org_it_' + run,
    role = 'ventro_runtime_it_' + run;
  if (
    process.env.NODE_ENV === 'production' ||
    !['127.0.0.1', 'localhost'].includes(url.hostname) ||
    !/^ventro_org_it_[a-f0-9]{32}$/.test(database) ||
    !/^ventro_runtime_it_[a-f0-9]{32}$/.test(role)
  )
    throw Error('Owned local database and runtime role required');
  const quote = (name: string) => '"' + name.replaceAll('"', '""') + '"';
  const admin = new Client({ connectionString: url.href });
  let fixture: Client | undefined,
    bootstrap: InstanceType<typeof PrismaService> | undefined,
    runtime: InstanceType<typeof PrismaService> | undefined,
    child: ChildProcess | undefined;
  let created = false,
    roleCreated = false;
  await admin.connect();
  try {
    await admin.query('CREATE DATABASE ' + quote(database));
    created = true;
    url.pathname = '/' + database;
    execFileSync(
      process.execPath,
      [compiled.resolve('prisma/build/index.js'), 'migrate', 'deploy'],
      {
        env: { ...process.env, DATABASE_URL: url.href, NODE_ENV: 'test' },
        stdio: 'pipe',
        timeout: 90000,
      },
    );
    // Credentials are ephemeral, random, never printed, and scoped to an owned fixture role.
    const roleSecret = randomBytes(32).toString('hex');
    await admin.query(
      `CREATE ROLE ${quote(role)} LOGIN PASSWORD '${roleSecret}' NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOBYPASSRLS`,
    );
    roleCreated = true;
    fixture = new Client({ connectionString: url.href });
    await fixture.connect();
    await fixture.query('GRANT CONNECT ON DATABASE ' + quote(database) + ' TO ' + quote(role));
    await fixture.query('GRANT USAGE ON SCHEMA public TO ' + quote(role));
    const tables = (
      await fixture.query(
        "SELECT tablename FROM pg_tables WHERE schemaname='public' AND tablename <> '_prisma_migrations'",
      )
    ).rows as Array<{ tablename: string }>;
    for (const row of tables)
      await fixture.query(
        'GRANT SELECT,INSERT,UPDATE,DELETE ON TABLE public.' +
          quote(row.tablename) +
          ' TO ' +
          quote(role),
      );
    bootstrap = new PrismaService(
      new ConfigService({ NODE_ENV: 'production', DATABASE_URL: url.href }) as never,
    );
    await expect(bootstrap.onModuleInit()).rejects.toThrow('non-owner runtime database role');
    const runtimeUrl = new URL(url);
    runtimeUrl.username = role;
    runtimeUrl.password = roleSecret;
    runtime = new PrismaService(
      new ConfigService({ NODE_ENV: 'production', DATABASE_URL: runtimeUrl.href }) as never,
    );
    await runtime.onModuleInit();
    expect(await runtime.user.count()).toBe(0);
    await expect(
      runtime.$executeRaw`CREATE TABLE public.security_privilege_probe (id integer)`,
    ).rejects.toThrow();
    await expect(runtime.$queryRaw`SELECT count(*) FROM "_prisma_migrations"`).rejects.toThrow();
    await fixture.query('GRANT CREATE ON SCHEMA public TO ' + quote(role));
    await expect(runtime.onModuleInit()).rejects.toThrow('non-owner runtime database role');
    await fixture.query('REVOKE CREATE ON SCHEMA public FROM ' + quote(role));
    await runtime.onModuleInit();
    const password = 'Restricted runtime fixture ' + run,
      email = 'runtime-' + run + '@example.test';
    await bootstrap.user.create({
      data: {
        email,
        name: 'Runtime fixture owner',
        passwordHash: await hash(password, { type: argon2id }),
        emailVerifiedAt: new Date(),
      },
    });
    const origin = 'http://127.0.0.1:3000';
    child = fork(resolve('test/integration-server.mjs'), [], {
      execArgv: [],
      silent: true,
      env: {
        ...process.env,
        DATABASE_URL: runtimeUrl.href,
        NODE_ENV: 'test',
        AUTH_RATE_NAMESPACE: 'runtime-it-' + run,
        AUTH_APP_URL: origin,
        WEB_ORIGINS: origin,
        LOG_LEVEL: 'silent',
        SMTP_HOST: '127.0.0.1',
        SMTP_PORT: '1025',
        SMTP_USER: '',
        SMTP_PASSWORD: '',
        SMTP_FROM: 'no-reply@ventro.test',
        SMTP_SECURE: 'false',
        SMTP_REQUIRE_TLS: 'false',
      },
    });
    child.stdout?.resume();
    child.stderr?.resume();
    const port = await new Promise<number>((done, reject) => {
      const timer = setTimeout(() => reject(Error('Owned runtime API startup timeout')), 60000);
      child!.once('message', (value: { port: number }) => {
        clearTimeout(timer);
        done(value.port);
      });
      child!.once('exit', () => {
        clearTimeout(timer);
        reject(Error('Owned runtime API exited'));
      });
    });
    const base = 'http://127.0.0.1:' + port;
    const login = await request(base)
      .post('/api/v1/auth/login')
      .set('Origin', origin)
      .set('X-Ventro-CSRF', '1')
      .send({ email, password })
      .expect(200);
    const cookie = (login.headers['set-cookie'] as unknown as string[])[0]!.split(';')[0]!;
    const org = await request(base)
      .post('/api/v1/organizations')
      .set('Cookie', cookie)
      .set('Origin', origin)
      .set('X-Ventro-CSRF', '1')
      .send({
        name: 'Restricted runtime organization',
        slug: 'runtime-' + run,
        description: '',
        website: '',
        contactEmail: '',
        timezone: 'Asia/Amman',
        locale: 'en',
      })
      .expect(201);
    await request(base)
      .get('/api/v1/organizations/' + (org.body.id as string))
      .set('Cookie', cookie)
      .expect(200);
    expect(await runtime.organization.count()).toBe(1);
    expect(await runtime.auditLog.count()).toBeGreaterThan(0);
  } finally {
    if (child && child.exitCode === null)
      await new Promise<void>((done) => {
        const timer = setTimeout(() => child!.kill(), 15000);
        child!.once('exit', () => {
          clearTimeout(timer);
          done();
        });
        if (child!.connected) child!.send('stop');
        else child!.kill();
      });
    await runtime?.onModuleDestroy();
    await bootstrap?.onModuleDestroy();
    await fixture?.end();
    if (created) await admin.query('DROP DATABASE ' + quote(database) + ' WITH (FORCE)');
    if (roleCreated) await admin.query('DROP ROLE ' + quote(role));
    await admin.end();
  }
}, 180000);

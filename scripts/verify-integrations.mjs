import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { randomUUID } from 'node:crypto';
import { fork, spawn, execFileSync } from 'node:child_process';
import { createServer } from 'node:net';
import { readFileSync, openSync, writeFileSync, mkdirSync, readdirSync } from 'node:fs';
mkdirSync('.local/phase2', { recursive: true });
const req = createRequire(resolve('apps/api/package.json'));
const { Client } = req('pg');
const env = { ...req('dotenv').parse(readFileSync('.env')), ...process.env };
const origin = 'http://127.0.0.1:3032';
const allProduction = process.argv.includes('--all-production');
const realtime = process.argv.includes('--realtime') || allProduction;
const testArguments = process.argv
  .slice(2)
  .filter((argument) => !['--realtime', '--all-production'].includes(argument));
if (allProduction && testArguments.length) throw Error('Use --all-production without file filters');
if (allProduction)
  testArguments.push(
    ...readdirSync('apps/web/test/ui')
      .filter((file) => file.endsWith('.spec.ts') && file !== 'design-system.spec.ts')
      .sort(),
  );
if (allProduction) {
  env.PLAYWRIGHT_JSON_OUTPUT_NAME ??= resolve('.local/phase2/production-browser.json');
  testArguments.push('--reporter=list,json,html');
}
const database = 'ventro_phase2_it_' + randomUUID().replaceAll('-', '');
if (!/^ventro_phase2_it_[a-f0-9]{32}$/.test(database)) throw Error('Unexpected test database');
const adminUrl = new URL(env.DATABASE_URL);
if (env.NODE_ENV === 'production' || !['localhost', '127.0.0.1'].includes(adminUrl.hostname))
  throw Error('Local nonproduction database required');
// Reject already occupied fixture ports before readiness can reach a foreign API.
// Check before connecting to PostgreSQL or creating any fixture database.
for (const port of [4040, 3032])
  await new Promise((done, reject) => {
    const probe = createServer();
    probe.once('error', () => reject(Error('Dedicated QA port ' + port + ' is already in use')));
    probe.listen(port, '127.0.0.1', () => probe.close(done));
  });
const admin = new Client({ connectionString: adminUrl.href });
const children = [];
await admin.connect();
await admin.query('CREATE DATABASE "' + database + '"');
const dbUrl = new URL(adminUrl);
dbUrl.pathname = '/' + database;
Object.assign(env, {
  DATABASE_URL: dbUrl.href,
  NODE_ENV: 'test',
  API_HOST: '127.0.0.1',
  API_PORT: '4040',
  API_INTERNAL_URL: 'http://127.0.0.1:4040',
  WEB_ORIGINS: origin + ',http://localhost:3032,http://127.0.0.1:3000,http://localhost:3000',
  AUTH_APP_URL: origin,
  AUTH_RATE_NAMESPACE: 'phase2-' + randomUUID().slice(0, 8),
  // Fixtures must never send through a real provider configured for development.
  SMTP_HOST: '127.0.0.1',
  SMTP_PORT: '1025',
  SMTP_SECURE: 'false',
  SMTP_REQUIRE_TLS: 'false',
  SMTP_USER: '',
  SMTP_PASSWORD: '',
  SMTP_FROM: 'no-reply@ventro.test',
  PLATFORM_ADMIN_BOOTSTRAP_EMAIL: '',
  ORGANIZATION_VERIFICATION_KEY: '17'.repeat(32),
  ...(allProduction ? { SWAGGER_ENABLED: 'false' } : {}),
});
async function ready(url) {
  for (let i = 0; i < 90; i++) {
    try {
      const r = await fetch(url);
      if (r.ok) return;
    } catch {
      // The isolated preview may still be starting.
    }
    await new Promise((r) => setTimeout(r, 500));
  }
  throw Error('Preview readiness timeout');
}
try {
  execFileSync(process.execPath, [req.resolve('prisma/build/index.js'), 'migrate', 'deploy'], {
    cwd: resolve('apps/api'),
    env,
    stdio: 'pipe',
    timeout: 90000,
  });
  const log = openSync('.local/phase2/e2e-api.log', 'a');
  children.push(
    spawn(process.execPath, ['apps/api/dist/main.js'], {
      env,
      stdio: ['ignore', log, log],
      windowsHide: true,
    }),
  );
  await ready(env.API_INTERNAL_URL + '/api/health');
  if (realtime) {
    const manifest = JSON.parse(readFileSync('apps/web/.next/routes-manifest.json', 'utf8'));
    const rewrites = Array.isArray(manifest.rewrites)
      ? manifest.rewrites
      : Object.values(manifest.rewrites).flat();
    const socket = rewrites.find((rewrite) => rewrite.source === '/socket.io');
    if (!socket) throw Error('Build the same-origin Socket.IO rewrite before realtime tests');
    const target = new URL(socket.destination);
    if (!['localhost', '127.0.0.1'].includes(target.hostname) || target.username || target.password)
      throw Error('Realtime browser verification requires a loopback rewrite target');
    const port = Number(target.port || (target.protocol === 'https:' ? 443 : 80));
    if (port !== 4040) {
      // Refuse to take over an existing service; only an owned child may satisfy readiness.
      await new Promise((done, reject) => {
        const probe = createServer();
        probe.once('error', () => reject(Error('Realtime fixture port is already in use')));
        probe.listen(port, '127.0.0.1', () => probe.close(done));
      });
      const socketApi = fork(resolve('apps/api/test/integration-server.mjs'), [], {
        env: { ...env, VENTRO_TEST_API_PORT: String(port) },
        execArgv: [],
        silent: true,
      });
      children.push(socketApi);
      socketApi.stdout?.on('data', (value) =>
        writeFileSync('.local/phase2/e2e-socket-api.log', value, { flag: 'a' }),
      );
      socketApi.stderr?.on('data', (value) =>
        writeFileSync('.local/phase2/e2e-socket-api.log', value, { flag: 'a' }),
      );
      await new Promise((done, reject) => {
        const timeout = setTimeout(() => reject(Error('Realtime fixture startup timeout')), 60000);
        socketApi.once('message', (message) => {
          clearTimeout(timeout);
          if (message?.port === port) done();
          else reject(Error('Unexpected realtime fixture readiness'));
        });
        socketApi.once('exit', () => {
          clearTimeout(timeout);
          reject(Error('Owned realtime API exited before readiness'));
        });
      });
    }
  }
  const webLog = openSync('.local/phase2/e2e-web.log', 'a');
  children.push(
    spawn(
      process.execPath,
      [
        'apps/web/node_modules/next/dist/bin/next',
        'start',
        'apps/web',
        '--hostname',
        '127.0.0.1',
        '--port',
        '3032',
      ],
      {
        env: { ...env, NODE_ENV: 'production' },
        stdio: ['ignore', webLog, webLog],
        windowsHide: true,
      },
    ),
  );
  await ready(origin + '/en');
  if (allProduction)
    execFileSync(process.execPath, [resolve('scripts/smoke.mjs')], {
      env: {
        ...env,
        SMOKE_API_URL: env.API_INTERNAL_URL,
        SMOKE_WEB_URL: origin,
        SMOKE_SWAGGER_ENABLED: 'false',
      },
      stdio: 'inherit',
      timeout: 120000,
    });
  writeFileSync(
    '.local/phase2/playwright.config.ts',
    `import base from '../../apps/web/playwright.config';\nimport {resolve} from 'node:path';\nexport default {...base,testDir:resolve(__dirname,'../../apps/web/test/ui'),use:{...base.use,baseURL:'${origin}'},webServer:undefined};\n`,
  );
  const webReq = createRequire(resolve('apps/web/package.json'));
  const tests = spawn(
    process.execPath,
    [
      webReq.resolve('@playwright/test/cli'),
      'test',
      '--config',
      '../../.local/phase2/playwright.config.ts',
      ...(testArguments.length ? testArguments : ['integration-boundaries.spec.ts']),
    ],
    { cwd: resolve('apps/web'), env, stdio: 'inherit', windowsHide: true },
  );
  const code = await new Promise((r) => tests.on('exit', r));
  process.exitCode = code ?? 1;
} finally {
  for (const child of children) child.kill();
  await admin.query('DROP DATABASE "' + database + '" WITH (FORCE)');
  await admin.end();
  console.log(
    'Only the dedicated browser fixture database was removed; existing project records preserved.',
  );
}

import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { randomUUID } from 'node:crypto';
import { spawn, execFileSync } from 'node:child_process';
import { readFileSync, openSync, writeFileSync, mkdirSync } from 'node:fs';
mkdirSync('.local/phase2', { recursive: true });
const req = createRequire(resolve('apps/api/package.json'));
const { Client } = req('pg');
const env = { ...req('dotenv').parse(readFileSync('.env')), ...process.env };
const origin = 'http://127.0.0.1:3032';
const database = 'ventro_phase2_it_' + randomUUID().replaceAll('-', '');
if (!/^ventro_phase2_it_[a-f0-9]{32}$/.test(database)) throw Error('Unexpected test database');
const adminUrl = new URL(env.DATABASE_URL);
if (env.NODE_ENV === 'production' || !['localhost', '127.0.0.1'].includes(adminUrl.hostname))
  throw Error('Local nonproduction database required');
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
  WEB_ORIGINS: origin + ',http://127.0.0.1:3000,http://localhost:3000',
  AUTH_APP_URL: origin,
  AUTH_RATE_NAMESPACE: 'phase2-' + randomUUID().slice(0, 8),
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
      ...(process.argv.slice(2).length
        ? process.argv.slice(2)
        : ['integration-boundaries.spec.ts']),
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

import { createRequire } from 'node:module';
import { readFileSync, writeFileSync, renameSync, unlinkSync, existsSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomUUID } from 'node:crypto';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const req = createRequire(resolve(root, 'apps/api/package.json'));
const { parse } = req('dotenv');
const { createTransport } = req('nodemailer');
class SetupError extends Error {}
const apply = process.argv.includes('--apply');
if (process.argv.slice(2).some((arg) => !['--check', '--apply'].includes(arg)))
  throw new SetupError('Use --check or --apply; never pass credentials on the command line');
const stagedPath = resolve(root, '.env.smtp.local');
const envPath = resolve(root, '.env');
let transport;
try {
  if (!existsSync(stagedPath))
    throw new SetupError('Create .env.smtp.local using docs/GMAIL_SMTP_SETUP.md');
  const staged = parse(readFileSync(stagedPath));
  const user = staged.SMTP_USER?.trim().toLowerCase();
  const password = staged.SMTP_PASSWORD?.replace(/\s/g, '');
  if (!user || !/^[a-z0-9.!#$%&'*+/=?^_`{|}~-]+@gmail\.com$/i.test(user))
    throw new SetupError('Set SMTP_USER to the Gmail sender account in .env.smtp.local');
  if (!password)
    throw new SetupError('SMTP_PASSWORD is missing in .env.smtp.local; use a Google App Password');
  if (!/^[a-z]{16}$/i.test(password))
    throw new SetupError(
      'SMTP_PASSWORD must be the 16-character Google App Password, not the website password',
    );
  const settings = {
    SMTP_HOST: 'smtp.gmail.com',
    SMTP_PORT: '465',
    SMTP_SECURE: 'true',
    SMTP_REQUIRE_TLS: 'true',
    SMTP_USER: user,
    SMTP_PASSWORD: password,
    SMTP_FROM: user,
  };
  const previous = readFileSync(envPath, 'utf8');
  transport = createTransport({
    host: settings.SMTP_HOST,
    port: 465,
    secure: true,
    requireTLS: true,
    auth: { user, pass: password },
    connectionTimeout: 5000,
    greetingTimeout: 5000,
    socketTimeout: 10000,
    disableFileAccess: true,
    disableUrlAccess: true,
    logger: false,
    debug: false,
  });
  await transport.verify();
  console.log('Gmail TLS connection and SMTP authentication verified. No email was sent.');
  if (apply) {
    if (readFileSync(envPath, 'utf8') !== previous)
      throw new SetupError(
        '.env changed during verification; retry without overwriting concurrent edits',
      );
    const newline = previous.includes('\r\n') ? '\r\n' : '\n';
    let next = previous;
    for (const [key, value] of Object.entries(settings)) {
      const pattern = new RegExp('^[ \\t]*(?:export[ \\t]+)?' + key + '[ \\t]*=.*$', 'gm');
      const line = key + '=' + JSON.stringify(value);
      next = pattern.test(next)
        ? next.replace(pattern, () => line)
        : next + (next.length && !next.endsWith('\n') ? newline : '') + line + newline;
    }
    const temporary = resolve(root, '.env.smtp-' + randomUUID() + '.tmp');
    try {
      writeFileSync(temporary, next, { mode: 0o600, flag: 'wx' });
      renameSync(temporary, envPath);
    } finally {
      if (existsSync(temporary)) unlinkSync(temporary);
    }
    console.log(
      'Verified SMTP settings saved. Existing database/auth settings preserved. Restart the API to load them.',
    );
  } else
    console.log(
      'Check only: application settings were not changed. Use --apply after a successful check.',
    );
} catch (error) {
  // Never log raw provider errors, AUTH exchanges or credential-bearing config.
  const code =
    typeof error?.code === 'string' && /^[A-Z_]{2,24}$/.test(error.code) ? error.code : undefined;
  const local = error instanceof SetupError;
  console.error(
    local
      ? error.message
      : 'SMTP verification failed' +
          (code ? ' (' + code + ')' : '') +
          '. Settings were not applied.',
  );
  process.exitCode = 1;
} finally {
  transport?.close();
}

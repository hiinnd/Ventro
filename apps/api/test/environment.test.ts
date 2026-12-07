import { createRequire } from 'node:module';
import { describe, expect, it } from 'vitest';

const requireCompiled = createRequire(import.meta.url);
const { validateEnvironment } = requireCompiled(
  '../dist/config/environment.js',
) as typeof import('../dist/config/environment.js');

const valid = {
  AUTH_SECRET: '01'.repeat(32),
  AUTH_APP_URL: 'http://localhost:3000',
  DATABASE_URL: 'postgresql://user:secret@localhost:5432/ventro',
  REDIS_URL: 'redis://localhost:6379',
  WEB_ORIGINS: 'http://localhost:3000',
};
describe('environment boundary', () => {
  it('validates private organization evidence encryption and retention settings without requiring them for attendee login', () => {
    const defaults = validateEnvironment(valid);
    expect(defaults.ORGANIZATION_VERIFICATION_KEY).toBeUndefined();
    expect(defaults.ORGANIZATION_VERIFICATION_PENDING_DAYS).toBe(180);
    expect(defaults.ORGANIZATION_VERIFICATION_DECISION_DAYS).toBe(90);
    expect(() =>
      validateEnvironment({ ...valid, ORGANIZATION_VERIFICATION_KEY: 'invalid-key' }),
    ).toThrow('ORGANIZATION_VERIFICATION_KEY');
    for (const days of [0, 366, -1, 1.5])
      expect(() =>
        validateEnvironment({ ...valid, ORGANIZATION_VERIFICATION_PENDING_DAYS: days }),
      ).toThrow('ORGANIZATION_VERIFICATION_PENDING_DAYS');
  });
  it('accepts exact development origins', () => {
    expect(validateEnvironment(valid).WEB_ORIGINS).toEqual(['http://localhost:3000']);
  });
  it.each(['*', 'http://localhost:3000/path', 'javascript:alert(1)', ''])(
    'rejects unsafe origin %s',
    (origin) => {
      expect(() => validateEnvironment({ ...valid, WEB_ORIGINS: origin })).toThrow('WEB_ORIGINS');
    },
  );
  it('requires HTTPS origins in production', () => {
    expect(() => validateEnvironment({ ...valid, NODE_ENV: 'production' })).toThrow('HTTPS');
  });
  it('rejects invalid ports and protocols', () => {
    expect(() => validateEnvironment({ ...valid, API_PORT: 0 })).toThrow('API_PORT');
    expect(() => validateEnvironment({ ...valid, DATABASE_URL: 'mysql://localhost/db' })).toThrow(
      'PostgreSQL',
    );
    expect(() => validateEnvironment({ ...valid, REDIS_URL: 'https://localhost' })).toThrow(
      'Redis',
    );
  });
  it('does not echo credentials from invalid configuration', () => {
    try {
      validateEnvironment({ ...valid, DATABASE_URL: 'super-secret-not-a-url' });
    } catch (error) {
      expect(String(error)).not.toContain('super-secret-not-a-url');
    }
  });
  it('rejects incomplete SMTP credentials without echoing their values', () => {
    for (const setting of [{ SMTP_USER: 'private-user' }, { SMTP_PASSWORD: 'private-password' }]) {
      expect(() => validateEnvironment({ ...valid, ...setting })).toThrow('SMTP_USER');
      try {
        validateEnvironment({ ...valid, ...setting });
      } catch (error) {
        expect(String(error)).not.toContain('private-user');
        expect(String(error)).not.toContain('private-password');
      }
    }
  });
});

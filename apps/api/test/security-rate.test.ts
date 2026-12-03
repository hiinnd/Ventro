import 'reflect-metadata';
import { createRequire } from 'node:module';
import { ConfigService } from '@nestjs/config';
import type { ExecutionContext } from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';
const compiled = createRequire(import.meta.url);
const { AuthRateGuard, AuthCookieService } = compiled(
  '../dist/auth/auth.guards.js',
) as typeof import('../dist/auth/auth.guards.js');
function fixture(action: string) {
  const counts = new Map<string, number>();
  const redis = {
    rateLimit: vi.fn(async (key: string) => {
      const count = (counts.get(key) ?? 0) + 1;
      counts.set(key, count);
      return { count, retryAfter: 57 };
    }),
  };
  const config = new ConfigService({
    NODE_ENV: 'test',
    AUTH_SECRET: '12'.repeat(32),
    AUTH_RATE_NAMESPACE: 'security-unit',
  });
  const auth = {
    authenticate: vi.fn(async (token: string) => ({
      user: { id: token.startsWith('b') ? 'second-user' : 'same-user' },
    })),
  };
  const guard = new AuthRateGuard(
    redis as never,
    config as never,
    { getAllAndOverride: () => action } as never,
    new AuthCookieService(config as never),
    auth as never,
  );
  const response = { setHeader: vi.fn() };
  const call = (token?: string, body: object = {}) =>
    guard.canActivate({
      getHandler: () => undefined,
      getClass: () => undefined,
      switchToHttp: () => ({
        getRequest: () => ({
          body,
          ip: '127.0.0.1',
          headers: { cookie: token ? 'ventro_session=' + token : undefined },
          socket: {},
        }),
        getResponse: () => response,
      }),
    } as unknown as ExecutionContext);
  return { call, redis, auth, response };
}
describe('security: account budgets cannot be selected by request payload or renewed credentials', () => {
  it('shares the protected profile budget despite distinct email and token payloads', async () => {
    const f = fixture('profile');
    for (let i = 0; i < 90; i++)
      await f.call('a'.repeat(64), { email: `recipient-${i}@example.test`, token: String(i) });
    await expect(
      f.call('a'.repeat(64), { email: 'different@example.test', token: 'different' }),
    ).rejects.toMatchObject({ status: 429 });
    expect(f.response.setHeader).toHaveBeenCalledWith('Retry-After', 57);
  });
  it('retains the invitation recipient budget across distinct sending accounts', async () => {
    const f = fixture('org-invite');
    for (let i = 0; i < 5; i++)
      await f.call(i % 2 ? 'a'.repeat(64) : 'b'.repeat(64), { email: 'same@example.test' });
    await expect(f.call('b'.repeat(64), { email: ' SAME@example.test ' })).rejects.toMatchObject({
      status: 429,
    });
    await expect(f.call('a'.repeat(64), { email: 'different@example.test' })).resolves.toBe(true);
  });
  it('keeps a renewal budget across rotated cookies and separates different users', async () => {
    const f = fixture('renew');
    for (let i = 0; i < 10; i++) await f.call(i.toString(16).padStart(64, '0'));
    await expect(f.call('a'.repeat(64))).rejects.toMatchObject({ status: 429 });
    await expect(f.call('b'.repeat(64))).resolves.toBe(true);
  });
  it('keeps login keyed by normalized email without looking up a session', async () => {
    const f = fixture('login');
    for (let i = 0; i < 10; i++)
      await f.call('a'.repeat(64), { email: i % 2 ? ' USER@example.test ' : 'user@example.test' });
    await expect(f.call(undefined, { email: 'user@example.test' })).rejects.toMatchObject({
      status: 429,
    });
    expect(f.auth.authenticate).not.toHaveBeenCalled();
  });
  it('enforces the network budget and Redis failures before a session database lookup', async () => {
    const limited = fixture('profile');
    limited.redis.rateLimit.mockResolvedValue({ count: 181, retryAfter: 57 });
    await expect(limited.call('a'.repeat(64))).rejects.toMatchObject({ status: 429 });
    expect(limited.auth.authenticate).not.toHaveBeenCalled();
    const failed = fixture('profile');
    failed.redis.rateLimit.mockRejectedValue(Error('private-redis-detail'));
    await expect(failed.call('a'.repeat(64))).rejects.toMatchObject({
      status: 503,
      message: 'Authentication temporarily unavailable',
    });
    expect(failed.auth.authenticate).not.toHaveBeenCalled();
  });
  it('fails closed on session storage errors without echoing infrastructure details', async () => {
    const f = fixture('profile');
    f.auth.authenticate.mockRejectedValue(Error('private-database-detail'));
    await expect(f.call('a'.repeat(64))).rejects.toMatchObject({
      status: 503,
      message: 'Authentication temporarily unavailable',
    });
  });
});

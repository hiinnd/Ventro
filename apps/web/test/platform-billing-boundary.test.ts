import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { organizationProxyTarget, proxyOrganization } from '../src/lib/organizations/proxy';
const id = '11111111-1111-4111-8111-111111111111',
  origin = 'http://127.0.0.1:3000';
const context = (path: string[]) => ({ params: Promise.resolve({ path }) });
describe('platform and subscription relay boundaries', () => {
  beforeEach(() => {
    vi.stubEnv('API_INTERNAL_URL', 'http://127.0.0.1:4000');
    vi.stubEnv('WEB_ORIGINS', origin);
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });
  it('allows only exact administrative, subscription and support operations', () => {
    for (const [resource, path, method] of [
      ['platform', ['statistics'], 'GET'],
      ['platform', ['manage', 'audit'], 'GET'],
      ['platform', ['subscriptions', id], 'PATCH'],
      ['organizations', [id, 'billing'], 'GET'],
      ['organizations', [id, 'billing', 'cancel'], 'POST'],
      ['support', [], 'POST'],
      ['reports', [], 'POST'],
    ] as const)
      expect(organizationProxyTarget(resource, [...path], method)).toBeDefined();
    for (const [resource, path, method] of [
      ['platform', ['manage', 'sessions'], 'GET'],
      ['platform', ['users', id, 'role'], 'PATCH'],
      ['platform', ['subscriptions', id], 'POST'],
      ['organizations', [id, 'billing'], 'PATCH'],
      ['reports', [], 'GET'],
      ['support', [id], 'GET'],
      ['platform', ['manage', '__proto__'], 'GET'],
    ] as const)
      expect(organizationProxyTarget(resource, [...path], method)).toBeUndefined();
  });
  it('rejects CSRF, duplicate queries, forged scope, oversize bodies and invalid JSON before forwarding', async () => {
    const fetcher = vi.fn();
    vi.stubGlobal('fetch', fetcher);
    for (const query of ['?q=a&q=b', '?state=INVALID', '?actorId=' + id, '?page=1&page=2'])
      expect(
        (
          await proxyOrganization(
            new Request(origin + '/api/platform/manage/users' + query),
            context(['manage', 'users']),
            'platform',
          )
        ).status,
      ).toBe(400);
    const mutation = (requestOrigin: string, body: string) =>
      new Request(origin + '/api/platform/subscriptions/' + id, {
        method: 'PATCH',
        headers: {
          Host: '127.0.0.1:3000',
          Origin: requestOrigin,
          'Content-Type': 'application/json',
          'X-Ventro-CSRF': '1',
        },
        body,
      });
    expect(
      (
        await proxyOrganization(
          mutation('https://evil.example', '{}'),
          context(['subscriptions', id]),
          'platform',
        )
      ).status,
    ).toBe(403);
    expect(
      (await proxyOrganization(mutation(origin, '[]'), context(['subscriptions', id]), 'platform'))
        .status,
    ).toBe(400);
    expect(
      (
        await proxyOrganization(
          mutation(origin, JSON.stringify({ reason: 'x'.repeat(17000) })),
          context(['subscriptions', id]),
          'platform',
        )
      ).status,
    ).toBe(413);
    expect(fetcher).not.toHaveBeenCalled();
  });
  it('validates upstream data, removes unexpected fields and never relays provider error details', async () => {
    const payload = {
      users: 2,
      activeUsers: 1,
      organizations: 1,
      publishedEvents: 1,
      registrations: 3,
      checkIns: 2,
      openReports: 0,
      openSupport: 0,
      grants: 0,
      paymentsEnabled: false,
      secret: 'must-not-leak',
    };
    const fetcher = vi
      .fn()
      .mockResolvedValue(new Response(JSON.stringify(payload), { status: 200 }));
    vi.stubGlobal('fetch', fetcher);
    const response = await proxyOrganization(
      new Request(origin + '/api/platform/statistics', { headers: { Cookie: 'unrelated=secret' } }),
      context(['statistics']),
      'platform',
    );
    expect(response.headers.get('Cache-Control')).toBe('no-store');
    expect(await response.json()).not.toHaveProperty('secret');
    fetcher.mockResolvedValue(
      new Response(JSON.stringify({ ...payload, paymentsEnabled: true }), { status: 200 }),
    );
    expect(
      (
        await proxyOrganization(
          new Request(origin + '/api/platform/statistics'),
          context(['statistics']),
          'platform',
        )
      ).status,
    ).toBe(502);
    fetcher.mockResolvedValue(
      new Response(JSON.stringify({ message: 'database password must-not-leak' }), { status: 500 }),
    );
    const failure = await proxyOrganization(
      new Request(origin + '/api/platform/statistics'),
      context(['statistics']),
      'platform',
    );
    expect(failure.status).toBe(500);
    expect(await failure.text()).not.toContain('must-not-leak');
  });
});

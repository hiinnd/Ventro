import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { notificationTarget, proxyNotifications } from '../src/lib/notifications/proxy';
import { organizationProxyTarget, proxyOrganization } from '../src/lib/organizations/proxy';
import { registrationProxyTarget, proxyRegistration } from '../src/lib/registrations/proxy';
const id = '11111111-1111-4111-8111-111111111111',
  origin = 'http://127.0.0.1:3000';
const context = (path: string[]) => ({ params: Promise.resolve({ path }) });
describe('notifications, analytics and attendee export relay boundaries', () => {
  beforeEach(() => {
    vi.stubEnv('API_INTERNAL_URL', 'http://127.0.0.1:4000');
    vi.stubEnv('WEB_ORIGINS', origin);
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });
  it('allows exact notification resources and refuses forged scopes, duplicate queries and invalid cursors', async () => {
    expect(notificationTarget([], 'GET')).toBeDefined();
    expect(notificationTarget(['preferences'], 'PATCH')).toBeDefined();
    expect(notificationTarget([id], 'PATCH')).toBeDefined();
    expect(notificationTarget(['read-all'], 'POST')).toBeDefined();
    for (const [parts, method] of [
      [[], 'POST'],
      [['auth', 'session'], 'GET'],
      [[id], 'GET'],
      [['preferences'], 'DELETE'],
    ] as const)
      expect(notificationTarget([...parts], method)).toBeUndefined();
    const fetcher = vi.fn();
    vi.stubGlobal('fetch', fetcher);
    for (const query of [
      '?limit=101',
      '?cursor=bad',
      '?filter=READ',
      '?userId=' + id,
      '?limit=1&limit=2',
    ])
      expect(
        (await proxyNotifications(new Request(origin + '/api/notifications' + query), context([])))
          .status,
      ).toBe(400);
    expect(fetcher).not.toHaveBeenCalled();
  });
  it('enforces origin, CSRF, JSON and UTF-8 byte bounds on notification writes', async () => {
    const fetcher = vi.fn();
    vi.stubGlobal('fetch', fetcher);
    const request = (requestOrigin: string, body: string) =>
      new Request(origin + '/api/notifications/preferences', {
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
      (await proxyNotifications(request('https://evil.example', '{}'), context(['preferences'])))
        .status,
    ).toBe(403);
    expect((await proxyNotifications(request(origin, '[]'), context(['preferences']))).status).toBe(
      400,
    );
    expect(
      (
        await proxyNotifications(
          request(origin, JSON.stringify({ text: 'أ'.repeat(9000) })),
          context(['preferences']),
        )
      ).status,
    ).toBe(413);
    expect(fetcher).not.toHaveBeenCalled();
  });
  it('forwards only the existing cookie and validates metadata without exposing provider errors or inventing inbox state', async () => {
    const fetcher = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            items: [],
            unreadCount: 0,
            nextCursor: null,
            generatedAt: new Date().toISOString(),
          }),
        ),
      )
      .mockResolvedValueOnce(
        new Response('{"private":"provider-secret"}', {
          status: 500,
          headers: { 'Retry-After': '30' },
        }),
      )
      .mockResolvedValueOnce(new Response('{"items":"invalid"}'));
    vi.stubGlobal('fetch', fetcher);
    const input = new Request(origin + '/api/notifications?organizationId=' + id, {
      headers: { Cookie: 'ventro_session=' + 'a'.repeat(64) + '; tracking=do-not-forward' },
    });
    const accepted = await proxyNotifications(input, context([]));
    expect(accepted.status).toBe(200);
    expect(accepted.headers.get('cache-control')).toBe('no-store');
    const forwarded = fetcher.mock.calls[0]!;
    expect(String(forwarded[0])).toContain('/api/v1/notifications?organizationId=' + id);
    expect(forwarded[1]).toMatchObject({ redirect: 'error', cache: 'no-store' });
    expect(new Headers(forwarded[1].headers).get('Cookie')).not.toContain('tracking');
    const rejected = await proxyNotifications(input, context([]));
    expect(rejected.status).toBe(500);
    expect(rejected.headers.get('Retry-After')).toBe('30');
    expect(await rejected.text()).not.toContain('provider-secret');
    expect((await proxyNotifications(input, context([]))).status).toBe(502);
  });
  it('restricts analytics method and date/event queries and rejects malformed upstream metrics', async () => {
    expect(
      organizationProxyTarget('organizations', [id, 'dashboard', 'analytics'], 'GET'),
    ).toBeDefined();
    expect(
      organizationProxyTarget('organizations', [id, 'dashboard', 'analytics'], 'POST'),
    ).toBeUndefined();
    const fetcher = vi.fn().mockResolvedValue(new Response('{"metrics":{"registrations":999}}'));
    vi.stubGlobal('fetch', fetcher);
    for (const query of ['?range=500', '?eventId=bad', '?range=7&range=30', '?userId=' + id])
      expect(
        (
          await proxyOrganization(
            new Request(origin + '/api/organizations/' + id + '/dashboard/analytics' + query),
            context([id, 'dashboard', 'analytics']),
            'organizations',
          )
        ).status,
      ).toBe(400);
    expect(fetcher).not.toHaveBeenCalled();
    expect(
      (
        await proxyOrganization(
          new Request(
            origin + '/api/organizations/' + id + '/dashboard/analytics?range=90&eventId=' + id,
          ),
          context([id, 'dashboard', 'analytics']),
          'organizations',
        )
      ).status,
    ).toBe(502);
    expect(String(fetcher.mock.calls[0]![0])).toContain('range=90&eventId=' + id);
  });
  it('streams only the authorized CSV export route with fixed safe download headers', async () => {
    const path = ['organizations', id, 'events', id, 'registrations', 'export'];
    expect(registrationProxyTarget(path, 'GET')?.csv).toBe(true);
    expect(registrationProxyTarget(path, 'POST')).toBeUndefined();
    const fetcher = vi
      .fn()
      .mockResolvedValueOnce(
        new Response('<script>unsafe</script>', { headers: { 'Content-Type': 'text/html' } }),
      )
      .mockResolvedValueOnce(
        new Response('\uFEFF"Name"\r\n"Fixture"\r\n', {
          headers: {
            'Content-Type': 'text/csv',
            'Content-Disposition': 'inline; filename="untrusted.html"',
          },
        }),
      );
    vi.stubGlobal('fetch', fetcher);
    const input = new Request(origin + '/api/registrations/' + path.join('/') + '?locale=ar');
    expect((await proxyRegistration(input, context(path))).status).toBe(502);
    const response = await proxyRegistration(input, context(path));
    expect(response.status).toBe(200);
    expect(response.headers.get('Content-Type')).toContain('text/csv');
    expect(response.headers.get('Content-Disposition')).toBe(
      'attachment; filename="ventro-registrations.csv"',
    );
    expect(response.headers.get('X-Content-Type-Options')).toBe('nosniff');
    expect(await response.text()).toContain('Fixture');
  });
});

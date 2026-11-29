import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest';
import { engagementTarget, proxyEngagement } from '../src/lib/engagement/proxy';
const event = '11111111-1111-4111-8111-111111111111';
const origin = 'http://127.0.0.1:3000';
const context = (path: string[]) => ({ params: Promise.resolve({ path }) });
describe('engagement relay boundary', () => {
  beforeEach(() => {
    vi.stubEnv('API_INTERNAL_URL', 'http://127.0.0.1:4000');
    vi.stubEnv('WEB_ORIGINS', origin);
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });
  it('allowlists resource/method pairs and explicit view queries', async () => {
    expect(engagementTarget(['events', event, 'state'], 'GET')).toBeDefined();
    expect(engagementTarget(['questions', event, 'hide'], 'POST')).toBeDefined();
    for (const [path, method] of [
      [['events', event, 'state'], 'POST'],
      [['auth', 'session'], 'GET'],
      [['events', '..', 'polls'], 'GET'],
    ] as const)
      expect(engagementTarget([...path], method)).toBeUndefined();
    const fetcher = vi.fn();
    vi.stubGlobal('fetch', fetcher);
    expect(
      (
        await proxyEngagement(
          new Request(
            origin + '/api/engagement/events/' + event + '/state?view=organizer&view=participant',
          ),
          context(['events', event, 'state']),
        )
      ).status,
    ).toBe(400);
    expect(fetcher).not.toHaveBeenCalled();
  });
  it('rejects foreign-origin writes and bounds multibyte JSON bytes before forwarding', async () => {
    const fetcher = vi.fn();
    vi.stubGlobal('fetch', fetcher);
    const request = (requestOrigin: string, body: string) =>
      new Request(origin + '/api/engagement/events/' + event + '/questions', {
        method: 'POST',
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
        await proxyEngagement(
          request('https://evil.example', '{}'),
          context(['events', event, 'questions']),
        )
      ).status,
    ).toBe(403);
    expect(
      (
        await proxyEngagement(
          request(origin, JSON.stringify({ content: 'أ'.repeat(9000) })),
          context(['events', event, 'questions']),
        )
      ).status,
    ).toBe(413);
    expect(fetcher).not.toHaveBeenCalled();
  });
  it('sanitizes upstream failures and rejects malformed successful responses', async () => {
    const fetcher = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ password: 'private-secret' }), { status: 500 }),
      )
      .mockResolvedValueOnce(new Response(JSON.stringify({ items: 'invalid' }), { status: 200 }));
    vi.stubGlobal('fetch', fetcher);
    const request = new Request(origin + '/api/engagement/events/' + event + '/live-polls');
    const failure = await proxyEngagement(request, context(['events', event, 'live-polls']));
    expect(failure.status).toBe(500);
    expect(await failure.text()).not.toContain('private-secret');
    expect((await proxyEngagement(request, context(['events', event, 'live-polls']))).status).toBe(
      502,
    );
  });
});

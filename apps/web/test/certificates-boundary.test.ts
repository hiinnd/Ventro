import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { certificateTarget, proxyCertificates } from '../src/lib/certificates/proxy';
import { readPublicPassport, readCertificateVerification } from '../src/lib/certificates/public';
const id = '11111111-1111-4111-8111-111111111111',
  origin = 'http://127.0.0.1:3000';
const context = (path: string[]) => ({ params: Promise.resolve({ path }) });
describe('certificate private relay and public proof boundary', () => {
  beforeEach(() => {
    vi.stubEnv('API_INTERNAL_URL', 'http://127.0.0.1:4000');
    vi.stubEnv('WEB_ORIGINS', origin);
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });
  it('allows only certificate resource/method/query combinations', async () => {
    expect(certificateTarget(['certificates', id, 'download'], 'GET')).toBeDefined();
    expect(
      certificateTarget(['organizations', id, 'events', id, 'certificates'], 'GET'),
    ).toBeDefined();
    for (const [path, method] of [
      [['auth', 'session'], 'GET'],
      [['certificates', 'me'], 'POST'],
      [['certificates', '..', 'download'], 'GET'],
      [['certificates', id, 'download'], 'PATCH'],
    ] as const)
      expect(certificateTarget([...path], method)).toBeUndefined();
    const fetcher = vi.fn();
    vi.stubGlobal('fetch', fetcher);
    for (const query of ['?limit=101', '?cursor=invalid', '?limit=1&limit=2', '?userId=' + id])
      expect(
        (
          await proxyCertificates(
            new Request(origin + '/api/certificates/certificates/me' + query),
            context(['certificates', 'me']),
          )
        ).status,
      ).toBe(400);
    expect(fetcher).not.toHaveBeenCalled();
  });
  it('rejects unsafe origins and multibyte oversized streamed requests before forwarding', async () => {
    const fetcher = vi.fn();
    vi.stubGlobal('fetch', fetcher);
    const request = (requestOrigin: string, body: string) =>
      new Request(origin + '/api/certificates/certificates/me/passport', {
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
        await proxyCertificates(
          request('https://evil.example', '{}'),
          context(['certificates', 'me', 'passport']),
        )
      ).status,
    ).toBe(403);
    expect(
      (
        await proxyCertificates(
          request(origin, JSON.stringify({ name: 'أ'.repeat(9000) })),
          context(['certificates', 'me', 'passport']),
        )
      ).status,
    ).toBe(413);
    expect(fetcher).not.toHaveBeenCalled();
  });
  it('sanitizes errors and prevents malformed JSON or HTML from becoming certificate downloads', async () => {
    const fetcher = vi
      .fn()
      .mockResolvedValueOnce(new Response('{"private":"provider-secret"}', { status: 500 }))
      .mockResolvedValueOnce(new Response('{"items":"invalid"}'))
      .mockResolvedValueOnce(
        new Response('<script>unsafe</script>', { headers: { 'Content-Type': 'text/html' } }),
      );
    vi.stubGlobal('fetch', fetcher);
    const request = new Request(origin + '/api/certificates/certificates/me');
    const failed = await proxyCertificates(request, context(['certificates', 'me']));
    expect(failed.status).toBe(500);
    expect(await failed.text()).not.toContain('provider-secret');
    expect((await proxyCertificates(request, context(['certificates', 'me']))).status).toBe(502);
    expect(
      (
        await proxyCertificates(
          new Request(origin + '/api/certificates/certificates/' + id + '/download'),
          context(['certificates', id, 'download']),
        )
      ).status,
    ).toBe(502);
  });
  it('keeps public proof lookups bounded and never treats malformed provider data as verified', async () => {
    const fetcher = vi
      .fn()
      .mockResolvedValueOnce(new Response('{"valid":true}'))
      .mockResolvedValueOnce(new Response('{}', { status: 404 }));
    vi.stubGlobal('fetch', fetcher);
    expect((await readCertificateVerification(id)).status).toBe(503);
    expect((await readPublicPassport('passport-test')).status).toBe(404);
    expect((await readPublicPassport('../auth/session')).status).toBe(404);
    expect(
      (await readPublicPassport('passport-test', new URLSearchParams('certificateCursor=bad')))
        .status,
    ).toBe(404);
    expect(fetcher).toHaveBeenCalledTimes(2);
    expect(fetcher.mock.calls[0]![1]).toMatchObject({ cache: 'no-store', redirect: 'error' });
  });
});

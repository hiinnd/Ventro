import { afterEach, describe, expect, it, vi } from 'vitest';
import { bodyBuffer } from '../src/lib/http/body';
import { proxyRegistration, registrationProxyTarget } from '../src/lib/registrations/proxy';

const id = '12345678-1234-4123-8123-123456789abc';
const context = (path: string[]) => ({ params: Promise.resolve({ path }) });
afterEach(() => vi.unstubAllGlobals());
describe('registration BFF resource and body boundaries', () => {
  it('allows only the intended registration, form and ticket methods', () => {
    expect(registrationProxyTarget(['events', 'workshop', 'registrations'], 'POST')).toBeDefined();
    expect(
      registrationProxyTarget(['organizations', id, 'events', id, 'registrations'], 'GET')?.query,
    ).toEqual(['page', 'q', 'status']);
    expect(registrationProxyTarget(['guest-tickets', id, 'download'], 'GET')?.schema).toBeNull();
    for (const path of [
      ['auth', 'profile'],
      ['platform', 'organizations'],
      ['events', '..', 'registrations'],
      ['tickets', id, 'delete'],
    ])
      expect(registrationProxyTarget(path, 'GET')).toBeUndefined();
    expect(registrationProxyTarget(['registrations', 'me'], 'POST')).toBeUndefined();
  });
  it('bounds actual UTF-8 bytes without trusting a missing content length', async () => {
    expect(
      await bodyBuffer(
        new Request('http://localhost', { method: 'POST', body: 'ش'.repeat(9000) }),
        16384,
      ),
    ).toBeUndefined();
    const small = await bodyBuffer(
      new Request('http://localhost', { method: 'POST', body: '{"name":"ضيف"}' }),
      16384,
    );
    expect(new TextDecoder().decode(small)).toBe('{"name":"ضيف"}');
  });
  it('rejects duplicate or unsupported queries and missing guest secrets before fetching', async () => {
    const fetcher = vi.fn();
    vi.stubGlobal('fetch', fetcher);
    for (const [url, path] of [
      ['http://localhost/api/registrations/registrations/me?role=OWNER', ['registrations', 'me']],
      [
        'http://localhost/api/registrations/registrations/me?page=1&page=2',
        ['registrations', 'me'],
      ],
      ['http://localhost/api/registrations/guest-tickets/' + id, ['guest-tickets', id]],
    ] as const)
      expect((await proxyRegistration(new Request(url), context([...path]))).status).toBe(400);
    expect(fetcher).not.toHaveBeenCalled();
  });
  it('rejects malformed successful upstream data instead of claiming registration or PDF success', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => Response.json({ unexpected: 'shape' })),
    );
    expect(
      (
        await proxyRegistration(
          new Request('http://localhost/api/registrations/registrations/me'),
          context(['registrations', 'me']),
        )
      ).status,
    ).toBe(502);
    expect(
      (
        await proxyRegistration(
          new Request('http://localhost/api/registrations/tickets/' + id + '/download'),
          context(['tickets', id, 'download']),
        )
      ).status,
    ).toBe(502);
    vi.stubGlobal(
      'fetch',
      vi.fn(
        async () =>
          new Response('%PDF-fixture', {
            headers: { 'Content-Type': 'application/pdf', 'Content-Disposition': 'attachment' },
          }),
      ),
    );
    const metadata = await proxyRegistration(
      new Request('http://localhost/api/registrations/tickets/' + id + '/download', {
        method: 'HEAD',
      }),
      context(['tickets', id, 'download']),
    );
    expect(metadata.headers.get('content-type')).toBe('application/pdf');
    expect(metadata.headers.get('content-disposition')).toBe('attachment');
    expect(await metadata.text()).toBe('');
  });
});

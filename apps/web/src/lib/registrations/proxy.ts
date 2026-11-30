import { NextResponse } from 'next/server';
import { z } from 'zod';
import {
  registrationFormSchema,
  registrationReceiptSchema,
  registrationLookupSchema,
  registrationListSchema,
  myRegistrationListSchema,
  ticketListSchema,
  checkInDashboardSchema,
  checkInReceiptSchema,
} from '@ventro/types';
import { authApiUrl } from '../auth/server';
import { authCookieHeader, isSafeAuthMutation } from '../auth/routes';
import { bodyBuffer } from '../http/body';

const uuid = '[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}';
const failure = (status: number, message: string) =>
  NextResponse.json({ message }, { status, headers: { 'Cache-Control': 'no-store' } });
export function registrationProxyTarget(segments: string[], method: string) {
  if (segments.some((segment) => !/^[a-z0-9-]{1,120}$/.test(segment))) return;
  const path = segments.join('/'),
    get = method === 'GET' || method === 'HEAD';
  const route = (schema: z.ZodType | null, query: string[] = [], csv = false) => ({
    path,
    schema,
    query,
    csv,
  });
  if (/^events\/[a-z0-9-]{1,120}\/registration-form$/.test(path) && get)
    return route(registrationFormSchema);
  if (/^events\/[a-z0-9-]{1,120}\/registrations$/.test(path) && method === 'POST')
    return route(registrationReceiptSchema);
  if (path === 'registrations/me' && get) return route(myRegistrationListSchema, ['page']);
  if (new RegExp('^registrations/' + uuid + '/receipt$').test(path) && get)
    return route(registrationLookupSchema, ['token']);
  if (path === 'tickets/me' && get) return route(ticketListSchema);
  if (new RegExp('^tickets/' + uuid + '/download$').test(path) && get) return route(null);
  if (new RegExp('^guest-tickets/' + uuid + '$').test(path) && get)
    return route(ticketListSchema.shape.items.element.extend({ attendeeName: z.string() }), [
      'token',
    ]);
  if (new RegExp('^guest-tickets/' + uuid + '/download$').test(path) && get)
    return route(null, ['token']);
  const event = 'organizations/' + uuid + '/events/' + uuid;
  if (new RegExp('^' + event + '/registrations/export$').test(path) && get)
    return route(null, ['q', 'status', 'locale'], true);
  if (new RegExp('^' + event + '/registrations$').test(path) && get)
    return route(registrationListSchema, ['page', 'q', 'status']);
  if (new RegExp('^' + event + '/registration-form$').test(path) && (get || method === 'POST'))
    return route(registrationFormSchema);
  if (new RegExp('^' + event + '/registration-form/publish$').test(path) && method === 'POST')
    return route(registrationFormSchema);
  if (new RegExp('^' + event + '/check-in$').test(path) && get)
    return route(checkInDashboardSchema);
  if (new RegExp('^' + event + '/check-in/scan$').test(path) && method === 'POST')
    return route(checkInReceiptSchema);
  if (
    new RegExp('^organizations/' + uuid + '/tickets/' + uuid + '/revoke$').test(path) &&
    method === 'POST'
  )
    return route(z.object({ id: z.uuid(), revokedAt: z.iso.datetime() }));
}
export async function proxyRegistration(
  request: Request,
  context: { params: Promise<{ path?: string[] }> },
) {
  const route = registrationProxyTarget((await context.params).path ?? [], request.method);
  if (!route) return failure(404, 'Resource unavailable');
  const url = new URL('/api/v1/' + route.path, authApiUrl('session'));
  const seen = new Set<string>();
  for (const [key, value] of new URL(request.url).searchParams) {
    if (!route.query.includes(key) || seen.has(key)) return failure(400, 'Invalid query');
    if (
      (key === 'page' && !/^[1-9][0-9]{0,3}$/.test(value)) ||
      (key === 'token' && !/^[a-f0-9]{64}$/.test(value)) ||
      (key === 'q' && value.length > 100) ||
      (key === 'status' && !['CONFIRMED', 'CANCELLED'].includes(value)) ||
      (key === 'locale' && !['en', 'ar'].includes(value))
    )
      return failure(400, 'Invalid query');
    seen.add(key);
    url.searchParams.set(key, value);
  }
  if (route.path.startsWith('guest-tickets/') && !seen.has('token'))
    return failure(400, 'Ticket link required');
  const headers = new Headers({ Cookie: authCookieHeader(request.headers.get('cookie')) });
  let body: Uint8Array<ArrayBuffer> | undefined;
  if (request.method === 'POST') {
    const allowed = (process.env.WEB_ORIGINS ?? 'http://127.0.0.1:3000,http://localhost:3000')
      .split(',')
      .map((value) => value.trim());
    if (!isSafeAuthMutation(request, allowed)) return failure(403, 'Request origin is not allowed');
    try {
      body = await bodyBuffer(request, 16384);
      if (!body) return failure(413, 'Request too large');
      const parsed: unknown = body.length ? JSON.parse(Buffer.from(body).toString('utf8')) : {};
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed))
        return failure(400, 'Invalid request');
    } catch {
      return failure(400, 'Invalid request');
    }
    headers.set('Content-Type', 'application/json');
    headers.set('Origin', request.headers.get('origin')!);
    headers.set('X-Ventro-CSRF', '1');
  }
  try {
    const response = await fetch(url, {
      method: request.method,
      headers,
      body,
      cache: 'no-store',
      redirect: 'error',
      signal: AbortSignal.timeout(15000),
    });
    if (!response.ok) {
      const rejected = failure(response.status, 'Registration request was not accepted');
      const retry = response.headers.get('retry-after');
      if (retry && /^\d{1,6}$/.test(retry)) rejected.headers.set('Retry-After', retry);
      return rejected;
    }
    if (
      !route.schema &&
      !response.headers.get('content-type')?.includes(route.csv ? 'text/csv' : 'application/pdf')
    )
      return failure(502, 'Invalid ticket response');
    if (request.method === 'HEAD') {
      const metadata = new Headers({
        'Cache-Control': 'no-store',
        'Content-Type': response.headers.get('content-type') ?? 'application/json',
      });
      const disposition = response.headers.get('content-disposition');
      if (disposition) metadata.set('Content-Disposition', disposition);
      return new NextResponse(null, {
        status: response.status,
        headers: metadata,
      });
    }
    if (!route.schema) {
      if (route.csv)
        return new NextResponse(response.body, {
          status: response.status,
          headers: {
            'Cache-Control': 'private, no-store',
            'Content-Type': 'text/csv; charset=utf-8',
            'Content-Disposition': 'attachment; filename="ventro-registrations.csv"',
            'X-Content-Type-Options': 'nosniff',
          },
        });
      return new NextResponse(await response.arrayBuffer(), {
        status: response.status,
        headers: {
          'Cache-Control': 'no-store',
          'Content-Type': 'application/pdf',
          'Content-Disposition': response.headers.get('content-disposition') ?? 'attachment',
        },
      });
    }
    const data = route.schema.parse(await response.json());
    return NextResponse.json(data, {
      status: response.status,
      headers: { 'Cache-Control': 'no-store' },
    });
  } catch {
    return failure(502, 'Registrations temporarily unavailable');
  }
}

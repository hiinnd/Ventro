import { NextResponse } from 'next/server';
import { z } from 'zod';
import {
  certificateIssuedSchema,
  certificateListSchema,
  certificateRevokedSchema,
  certificateTemplateSchema,
  certificateTemplatesSchema,
  certificateVerificationSchema,
  passportSchema,
  publicPassportSchema,
} from '@ventro/types';
import { authCookieHeader, isSafeAuthMutation } from '../auth/routes';
import { authApiUrl } from '../auth/server';
import { bodyBuffer } from '../http/body';

const uuid = '[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}';
const fail = (status: number) =>
  NextResponse.json(
    { message: 'Certificate request unavailable' },
    { status, headers: { 'Cache-Control': 'no-store' } },
  );
export function certificateTarget(parts: string[], method: string) {
  if (parts.some((part) => !/^[a-z0-9-]{1,120}$/.test(part))) return;
  const path = parts.join('/');
  const route = (schema: z.ZodType, query: string[] = [], pdf = false) => ({
    path,
    schema,
    query,
    pdf,
  });
  if (path === 'certificates/me' && method === 'GET')
    return route(certificateListSchema, ['cursor', 'limit']);
  if (path === 'certificates/me/passport') {
    if (method === 'GET')
      return route(passportSchema, ['certificateCursor', 'attendanceCursor', 'limit']);
    if (method === 'PATCH') return route(passportSchema);
  }
  if (method === 'GET' && new RegExp('^certificates/' + uuid + '/download$').test(path))
    return route(z.never(), [], true);
  if (method === 'GET' && new RegExp('^certificates/verify/' + uuid + '$').test(path))
    return route(certificateVerificationSchema);
  if (method === 'GET' && /^passports\/[a-z0-9-]{1,80}$/.test(path))
    return route(publicPassportSchema, ['certificateCursor', 'attendanceCursor', 'limit']);
  const event = '^organizations/' + uuid + '/events/' + uuid;
  if (new RegExp(event + '/certificate-templates$').test(path)) {
    if (method === 'GET') return route(certificateTemplatesSchema);
    if (method === 'POST') return route(certificateTemplateSchema);
  }
  if (
    method === 'POST' &&
    new RegExp(event + '/certificate-templates/' + uuid + '/issue$').test(path)
  )
    return route(certificateIssuedSchema);
  if (method === 'GET' && new RegExp(event + '/certificates$').test(path))
    return route(certificateListSchema, ['cursor', 'limit']);
  if (
    method === 'POST' &&
    new RegExp('^organizations/' + uuid + '/certificates/' + uuid + '/revoke$').test(path)
  )
    return route(certificateRevokedSchema);
}
export async function proxyCertificates(
  request: Request,
  context: { params: Promise<{ path?: string[] }> },
) {
  const route = certificateTarget((await context.params).path ?? [], request.method);
  if (!route) return fail(404);
  const params = new URL(request.url).searchParams;
  for (const key of params.keys()) {
    if (!route.query.includes(key) || params.getAll(key).length !== 1) return fail(400);
    if (
      key === 'limit'
        ? !/^(?:[1-9]\d?|100)$/.test(params.get(key)!)
        : !new RegExp('^' + uuid + '$').test(params.get(key)!)
    )
      return fail(400);
  }
  const headers = new Headers({ Cookie: authCookieHeader(request.headers.get('cookie')) });
  let body: Uint8Array<ArrayBuffer> | undefined;
  if (request.method !== 'GET') {
    const origins = (process.env.WEB_ORIGINS ?? 'http://127.0.0.1:3000,http://localhost:3000')
      .split(',')
      .map((value) => value.trim());
    if (!isSafeAuthMutation(request, origins)) return fail(403);
    try {
      body = await bodyBuffer(request, 16384);
      if (!body) return fail(413);
      const value: unknown = JSON.parse(Buffer.from(body).toString('utf8'));
      if (!value || typeof value !== 'object' || Array.isArray(value)) return fail(400);
    } catch {
      return fail(400);
    }
    headers.set('Content-Type', 'application/json');
    headers.set('Origin', request.headers.get('origin')!);
    headers.set('X-Ventro-CSRF', '1');
  }
  try {
    const url = new URL('/api/v1/' + route.path, authApiUrl('session'));
    url.search = params.toString();
    const response = await fetch(url, {
      method: request.method,
      headers,
      body,
      cache: 'no-store',
      redirect: 'error',
      signal: AbortSignal.timeout(15000),
    });
    if (!response.ok) {
      const error = fail(response.status);
      const retry = response.headers.get('retry-after');
      if (retry && /^\d{1,6}$/.test(retry)) error.headers.set('Retry-After', retry);
      return error;
    }
    if (route.pdf) {
      if (!response.headers.get('content-type')?.startsWith('application/pdf') || !response.body)
        return fail(502);
      const disposition = response.headers.get('content-disposition') ?? '';
      const filename =
        disposition.match(/ventro-certificate-([a-f0-9-]{36})\.pdf/)?.[0] ??
        'ventro-certificate.pdf';
      return new NextResponse(response.body, {
        status: 200,
        headers: {
          'Content-Type': 'application/pdf',
          'Content-Disposition': 'attachment; filename="' + filename + '"',
          'Cache-Control': 'private, no-store',
          'X-Content-Type-Options': 'nosniff',
        },
      });
    }
    return NextResponse.json(route.schema.parse(await response.json()), {
      status: response.status,
      headers: { 'Cache-Control': 'no-store' },
    });
  } catch {
    return fail(502);
  }
}

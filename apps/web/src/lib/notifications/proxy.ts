import { NextResponse } from 'next/server';
import { z } from 'zod';
import {
  deliveryHistorySchema,
  notificationListSchema,
  notificationPreferencesSchema,
} from '@ventro/types';
import { authApiUrl } from '../auth/server';
import { authCookieHeader, isSafeAuthMutation } from '../auth/routes';
import { bodyBuffer } from '../http/body';

const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;
const message = z.object({ message: z.string() });
export function notificationTarget(
  parts: string[],
  method: string,
): { path: string; schema: z.ZodType; query: string[] } | undefined {
  const path = parts.join('/');
  if (parts.length === 0 && method === 'GET')
    return {
      path,
      schema: notificationListSchema,
      query: ['organizationId', 'cursor', 'limit', 'filter'],
    };
  if (parts.length !== 1) return;
  if (path === 'preferences' && ['GET', 'PATCH'].includes(method))
    return { path, schema: notificationPreferencesSchema, query: [] };
  if (path === 'deliveries' && method === 'GET')
    return { path, schema: deliveryHistorySchema, query: ['organizationId', 'cursor', 'limit'] };
  if ((path === 'read-all' && method === 'POST') || (uuid.test(path) && method === 'PATCH'))
    return { path, schema: message, query: [] };
}
const fail = (status: number, headers?: Headers) =>
  NextResponse.json(
    { message: 'Notification request unavailable' },
    {
      status,
      headers: new Headers({ ...Object.fromEntries(headers ?? []), 'Cache-Control': 'no-store' }),
    },
  );
export async function proxyNotifications(
  request: Request,
  context: { params: Promise<{ path?: string[] }> },
) {
  const route = notificationTarget((await context.params).path ?? [], request.method);
  if (!route) return fail(404);
  const url = new URL(
    '/api/v1/notifications' + (route.path ? '/' + route.path : ''),
    authApiUrl('session'),
  );
  const seen = new Set<string>();
  for (const [key, value] of new URL(request.url).searchParams) {
    if (
      !route.query.includes(key) ||
      seen.has(key) ||
      (['organizationId', 'cursor'].includes(key) && !uuid.test(value)) ||
      (key === 'limit' && (!/^[1-9][0-9]{0,2}$/.test(value) || Number(value) > 100)) ||
      (key === 'filter' && !['ALL', 'UNREAD'].includes(value))
    )
      return fail(400);
    seen.add(key);
    url.searchParams.set(key, value);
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
      const value: unknown = body.length ? JSON.parse(Buffer.from(body).toString('utf8')) : {};
      if (!value || typeof value !== 'object' || Array.isArray(value)) return fail(400);
    } catch {
      return fail(400);
    }
    headers.set('Content-Type', 'application/json');
    headers.set('Origin', request.headers.get('origin')!);
    headers.set('X-Ventro-CSRF', '1');
  }
  try {
    const upstream = await fetch(url, {
      method: request.method,
      body,
      headers,
      redirect: 'error',
      cache: 'no-store',
      signal: AbortSignal.timeout(15000),
    });
    const outgoing = new Headers({ 'Cache-Control': 'no-store' });
    const retry = upstream.headers.get('retry-after');
    if (retry && /^\d+$/.test(retry)) outgoing.set('Retry-After', retry);
    if (!upstream.ok) return fail(upstream.status, outgoing);
    return NextResponse.json(route.schema.parse(await upstream.json()), {
      status: upstream.status,
      headers: outgoing,
    });
  } catch {
    return fail(502);
  }
}

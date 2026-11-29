import { NextResponse } from 'next/server';
import { z } from 'zod';
import {
  engagementEventOptionsSchema,
  engagementPollListSchema,
  engagementPollSchema,
  engagementQuestionListSchema,
  engagementQuestionSchema,
  engagementRoomInfoSchema,
  engagementStateSchema,
} from '@ventro/types';
import { authApiUrl } from '../auth/server';
import { authCookieHeader, isSafeAuthMutation } from '../auth/routes';
import { bodyBuffer } from '../http/body';

const uuid = '[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}';
const fail = (status: number, message: string) =>
  NextResponse.json({ message }, { status, headers: { 'Cache-Control': 'no-store' } });
export function engagementTarget(segments: string[], method: string) {
  if (segments.some((segment) => !/^[a-z0-9-]{1,120}$/.test(segment))) return;
  const path = segments.join('/');
  const route = (schema: z.ZodType, view = false) => ({ path, schema, view });
  if (new RegExp('^organizations/' + uuid + '/events$').test(path) && method === 'GET')
    return route(engagementEventOptionsSchema);
  if (/^rooms\/[a-z0-9-]{1,120}$/.test(path) && method === 'GET')
    return route(engagementRoomInfoSchema, true);
  const event = '^events/' + uuid;
  if (new RegExp(event + '/state$').test(path) && method === 'GET')
    return route(engagementStateSchema, true);
  if (new RegExp(event + '/room$').test(path) && method === 'GET')
    return route(z.object({ id: z.uuid(), organizationId: z.uuid() }));
  if (new RegExp(event + '/(?:polls|live-polls)$').test(path) && method === 'GET')
    return route(engagementPollListSchema);
  if (new RegExp(event + '/polls$').test(path) && method === 'POST')
    return route(engagementPollSchema);
  if (new RegExp('^polls/' + uuid + '/(?:launch|close|vote)$').test(path) && method === 'POST')
    return route(engagementPollSchema);
  if (new RegExp(event + '/questions$').test(path)) {
    if (method === 'GET') return route(engagementQuestionListSchema);
    if (method === 'POST') return route(engagementQuestionSchema);
  }
  if (new RegExp('^questions/' + uuid + '/upvote$').test(path) && method === 'POST')
    return route(engagementQuestionListSchema);
  if (
    new RegExp('^questions/' + uuid + '/(?:approve|answer|hide)$').test(path) &&
    method === 'POST'
  )
    return route(engagementQuestionSchema);
}
export async function proxyEngagement(
  request: Request,
  context: { params: Promise<{ path?: string[] }> },
) {
  const route = engagementTarget((await context.params).path ?? [], request.method);
  if (!route) return fail(404, 'Resource unavailable');
  const search = new URL(request.url).searchParams;
  if (
    [...search.keys()].some((key) => key !== 'view' || !route.view) ||
    search.getAll('view').length > 1 ||
    (search.has('view') && !['participant', 'organizer', 'presenter'].includes(search.get('view')!))
  )
    return fail(400, 'Invalid query');
  const url = new URL('/api/v1/engagement/' + route.path, authApiUrl('session'));
  if (search.has('view')) url.searchParams.set('view', search.get('view')!);
  const headers = new Headers({ Cookie: authCookieHeader(request.headers.get('cookie')) });
  let body: Uint8Array<ArrayBuffer> | undefined;
  if (request.method === 'POST') {
    const origins = (process.env.WEB_ORIGINS ?? 'http://127.0.0.1:3000,http://localhost:3000')
      .split(',')
      .map((value) => value.trim());
    if (!isSafeAuthMutation(request, origins)) return fail(403, 'Request origin is not allowed');
    try {
      body = await bodyBuffer(request, 16384);
      if (!body) return fail(413, 'Request too large');
      const parsed: unknown = body.length ? JSON.parse(Buffer.from(body).toString('utf8')) : {};
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed))
        return fail(400, 'Invalid request');
    } catch {
      return fail(400, 'Invalid request');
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
      const failure = fail(response.status, 'Engagement request was not accepted');
      const retry = response.headers.get('retry-after');
      if (retry && /^\d{1,6}$/.test(retry)) failure.headers.set('Retry-After', retry);
      return failure;
    }
    return NextResponse.json(route.schema.parse(await response.json()), {
      status: response.status,
      headers: { 'Cache-Control': 'no-store' },
    });
  } catch {
    return fail(502, 'Engagement temporarily unavailable');
  }
}

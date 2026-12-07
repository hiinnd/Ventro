import { bodyBuffer } from '../http/body';
import { NextResponse } from 'next/server';
import { z } from 'zod';
import {
  authSessionSchema,
  invitationListSchema,
  invitationSchema,
  memberListSchema,
  organizationListSchema,
  organizationSchema,
  platformOrganizationListSchema,
  dashboardOverviewSchema,
  dashboardActivityListSchema,
  dashboardNoticesSchema,
  eventListSchema,
  eventSchema,
  registrationFormSchema,
  registrationListSchema,
  checkInDashboardSchema,
  checkInReceiptSchema,
  analyticsSchema,
  platformStatisticsSchema,
  platformListSchemas,
  billingOverviewSchema,
  supportListSchema,
  approvalStatusSchema,
  approvalReviewSchema,
  verificationSchema,
} from '@ventro/types';
import { authApiUrl } from '../auth/server';
import { authCookieHeader, isSafeAuthMutation } from '../auth/routes';
const uuid = '[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}';
const message = z.object({ message: z.string() });
export function organizationProxyTarget(resource: string, segments: string[], method: string) {
  if (segments.some((part) => !/^[a-z0-9-]+$/.test(part))) return;
  const path = segments.join('/');
  if (resource === 'platform') {
    const route = (schema: z.ZodType) => ({
      path: 'platform/' + path,
      schema,
      logo: false,
      upload: false,
    });
    if (
      method === 'PATCH' &&
      new RegExp('^(organizations|events)/' + uuid + '/approval$').test(path)
    )
      return route(z.object({ approvalStatus: approvalStatusSchema }));
    if (method === 'GET') {
      if (new RegExp('^events/' + uuid + '/cover$').test(path))
        return { ...route(message), logo: true };
      if (path === 'organizations') return route(platformOrganizationListSchema);
      if (path === 'statistics') return route(platformStatisticsSchema);
      const kind = segments[1];
      if (segments.length === 2 && segments[0] === 'manage' && kind) {
        if (kind === 'subscriptions') return route(platformListSchemas.organizations);
        if (Object.hasOwn(platformListSchemas, kind))
          return route(platformListSchemas[kind as keyof typeof platformListSchemas]);
      }
      if (new RegExp('^subscriptions/' + uuid + '$').test(path))
        return route(billingOverviewSchema);
    }
    if (
      method === 'PATCH' &&
      new RegExp(
        '^((users|organizations)/' +
          uuid +
          '/status|events/' +
          uuid +
          '/moderation|(subscriptions|support|reports)/' +
          uuid +
          ')$',
      ).test(path)
    )
      return route(message);
    return;
  }
  if (resource === 'support' || resource === 'reports') {
    if (path || !['GET', 'POST'].includes(method) || (resource === 'reports' && method === 'GET'))
      return;
    return {
      path: resource,
      schema: method === 'GET' ? supportListSchema : z.object({ id: z.uuid() }),
      logo: false,
      upload: false,
    };
  }
  if (resource !== 'organizations') return;
  const route = (schema: z.ZodType, logo = false, upload = false) => ({
    path: 'organizations' + (path ? '/' + path : ''),
    schema,
    logo,
    upload,
  });
  if (new RegExp('^' + uuid + '/verification$').test(path) && ['GET', 'PATCH'].includes(method))
    return route(verificationSchema);
  if (
    new RegExp(
      '^' + uuid + '/verification/documents/(registration|authorization|affiliation)$',
    ).test(path) &&
    method === 'POST'
  )
    return route(verificationSchema, false, true);
  if (
    new RegExp('^' + uuid + '/verification/documents/' + uuid + '$').test(path) &&
    ['GET', 'DELETE'].includes(method)
  )
    return { ...route(verificationSchema), privateDocument: method === 'GET' };
  if (!path && ['GET', 'POST'].includes(method))
    return route(method === 'GET' ? organizationListSchema : organizationSchema);
  if (method === 'POST' && new RegExp('^' + uuid + '/approval$').test(path))
    return route(
      z.object({ approvalStatus: approvalStatusSchema, approvalReview: approvalReviewSchema }),
    );
  if (new RegExp('^' + uuid + '/billing$').test(path) && method === 'GET')
    return route(billingOverviewSchema);
  if (new RegExp('^' + uuid + '/billing/cancel$').test(path) && method === 'POST')
    return route(message);
  if (new RegExp('^' + uuid + '/ai$').test(path) && ['GET', 'POST'].includes(method))
    return route(
      method === 'GET'
        ? z.object({
            enabled: z.boolean(),
            provider: z.string().nullable(),
            dailyLimit: z.number(),
          })
        : z.object({
            content: z.string(),
            aiGenerated: z.literal(true),
            requiresReview: z.literal(true),
            provider: z.string(),
          }),
    );
  if (path === 'dashboard-options' && method === 'GET') return route(organizationListSchema);
  if (new RegExp('^' + uuid + '/dashboard/overview$').test(path) && method === 'GET')
    return route(dashboardOverviewSchema);
  if (new RegExp('^' + uuid + '/dashboard/activity$').test(path) && method === 'GET')
    return route(dashboardActivityListSchema);
  if (new RegExp('^' + uuid + '/dashboard/notices$').test(path) && method === 'GET')
    return route(dashboardNoticesSchema);
  if (new RegExp('^' + uuid + '/dashboard/analytics$').test(path) && method === 'GET')
    return route(analyticsSchema);
  if (new RegExp('^' + uuid + '/dashboard/search$').test(path) && method === 'POST')
    return route(memberListSchema);
  if (new RegExp('^' + uuid + '/events/check-in-options$').test(path) && method === 'GET')
    return route(eventListSchema);
  if (new RegExp('^' + uuid + '/events$').test(path) && ['GET', 'POST'].includes(method))
    return route(method === 'GET' ? eventListSchema : eventSchema);
  if (
    new RegExp('^' + uuid + '/events/' + uuid + '$').test(path) &&
    ['GET', 'PATCH'].includes(method)
  )
    return route(eventSchema);
  if (
    new RegExp('^' + uuid + '/events/' + uuid + '/(publish|unpublish|cancel|duplicate)$').test(
      path,
    ) &&
    method === 'POST'
  )
    return route(eventSchema);
  if (new RegExp('^' + uuid + '/events/' + uuid + '/cover$').test(path) && method === 'POST')
    return route(eventSchema, false, true);
  if (
    new RegExp('^' + uuid + '/events/' + uuid + '/registration-form$').test(path) &&
    ['GET', 'POST'].includes(method)
  )
    return route(registrationFormSchema);
  if (
    new RegExp('^' + uuid + '/events/' + uuid + '/registration-form/publish$').test(path) &&
    method === 'POST'
  )
    return route(registrationFormSchema);
  if (new RegExp('^' + uuid + '/events/' + uuid + '/registrations$').test(path) && method === 'GET')
    return route(registrationListSchema);
  if (new RegExp('^' + uuid + '/events/' + uuid + '/check-in$').test(path) && method === 'GET')
    return route(checkInDashboardSchema);
  if (
    new RegExp('^' + uuid + '/events/' + uuid + '/check-in/scan$').test(path) &&
    method === 'POST'
  )
    return route(checkInReceiptSchema);
  if (path === 'invitations' && method === 'GET') return route(invitationListSchema);
  if (path === 'invitations/resolve' && method === 'POST') return route(invitationSchema);
  if (new RegExp('^invitations/' + uuid + '/(accept|reject)$').test(path) && method === 'POST')
    return route(message);
  if (new RegExp('^' + uuid + '$').test(path) && ['GET', 'PATCH'].includes(method))
    return route(organizationSchema);
  if (new RegExp('^' + uuid + '/activate$').test(path) && method === 'POST')
    return route(authSessionSchema);
  if (new RegExp('^' + uuid + '/members$').test(path) && method === 'GET')
    return route(memberListSchema);
  if (
    new RegExp('^' + uuid + '/members/' + uuid + '$').test(path) &&
    ['PATCH', 'DELETE'].includes(method)
  )
    return route(message);
  if (new RegExp('^' + uuid + '/invitations$').test(path) && ['GET', 'POST'].includes(method))
    return route(method === 'GET' ? invitationListSchema : invitationSchema);
  if (new RegExp('^' + uuid + '/invitations/' + uuid + '$').test(path) && method === 'DELETE')
    return route(message);
  if (new RegExp('^' + uuid + '/logo$').test(path) && ['GET', 'POST', 'DELETE'].includes(method))
    return route(message, method === 'GET', method === 'POST');
}
const failure = (status: number, message: string) =>
  NextResponse.json({ message }, { status, headers: { 'Cache-Control': 'no-store' } });
export async function proxyOrganization(
  request: Request,
  context: { params: Promise<{ path?: string[] }> },
  resource: 'organizations' | 'platform' | 'support' | 'reports',
) {
  const route = organizationProxyTarget(
    resource,
    (await context.params).path ?? [],
    request.method,
  );
  if (!route) return failure(404, 'Resource unavailable');
  const incoming = new URL(request.url);
  const url = new URL('/api/v1/' + route.path, authApiUrl('session'));
  const seen = new Set<string>();
  for (const [key, value] of incoming.searchParams) {
    if (route.path.startsWith('platform/manage/')) {
      if (seen.has(key)) return failure(400, 'Invalid query');
      seen.add(key);
      if (
        (key === 'q' && value.length <= 120) ||
        (key === 'approval' &&
          ['NOT_SUBMITTED', 'PENDING', 'APPROVED', 'REJECTED', 'LEGACY'].includes(value)) ||
        (key === 'state' && ['OPEN', 'IN_REVIEW', 'RESOLVED', 'DISMISSED'].includes(value))
      ) {
        url.searchParams.set(key, value);
        continue;
      }
    }
    if (route.path.endsWith('/dashboard/analytics')) {
      if (seen.has(key) || !['page', 'range', 'eventId'].includes(key))
        return failure(400, 'Invalid analytics query');
      seen.add(key);
      if (
        (key === 'range' && ['7', '30', '90'].includes(value)) ||
        (key === 'eventId' && new RegExp('^' + uuid + '$').test(value))
      ) {
        url.searchParams.set(key, value);
        continue;
      }
    }
    if (
      key === 'range' &&
      route.path.endsWith('/dashboard/overview') &&
      ['7', '30'].includes(value)
    ) {
      url.searchParams.set(key, value);
      continue;
    }
    if (
      key === 'action' &&
      route.path.endsWith('/dashboard/activity') &&
      ['ALL', 'TEAM', 'INVITATIONS', 'SETTINGS'].includes(value)
    ) {
      url.searchParams.set(key, value);
      continue;
    }
    if (key === 'v' && route.logo && /^[a-f0-9]{64}$/.test(value)) continue;
    if (key !== 'page' || !/^[1-9][0-9]{0,3}$/.test(value)) return failure(400, 'Invalid page');
    url.searchParams.set(key, value);
  }
  const headers = new Headers({ Cookie: authCookieHeader(request.headers.get('cookie')) });
  let body: Uint8Array<ArrayBuffer> | undefined;
  if (request.method !== 'GET') {
    const allowed = (process.env.WEB_ORIGINS ?? 'http://127.0.0.1:3000,http://localhost:3000')
      .split(',')
      .map((value) => value.trim());
    if (
      !isSafeAuthMutation(
        request,
        allowed,
        route.upload ? 'multipart/form-data' : 'application/json',
      )
    )
      return failure(403, 'Request origin is not allowed');
    try {
      const bytes = await bodyBuffer(request, route.upload ? 3 * 1024 * 1024 : 16384);
      if (!bytes) return failure(413, 'Request too large');
      body = bytes;
      if (!route.upload) {
        const parsed: unknown = JSON.parse(Buffer.from(bytes).toString('utf8'));
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed))
          return failure(400, 'Invalid request');
      }
    } catch {
      return failure(400, 'Invalid request');
    }
    headers.set('Content-Type', request.headers.get('content-type')!);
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
    const outgoing = new Headers({ 'Cache-Control': 'no-store' });
    const retry = response.headers.get('retry-after');
    if (retry && /^\d+$/.test(retry)) outgoing.set('Retry-After', retry);
    if (!response.ok) {
      const known = new Set([
        'Keep at least one active organization owner',
        'This address is already a member',
        'Choose a different organization slug',
        'Invitation unavailable. It may have expired or been replaced.',
        'Choose a valid, static PNG, JPEG or WebP image',
        'Membership limit reached',
        'Pending invitation limit reached',
        'Organization limit reached',
      ]);
      const error = (await response.json().catch(() => ({}))) as { message?: unknown };
      const safe =
        typeof error.message === 'string' && known.has(error.message)
          ? error.message
          : response.status === 401
            ? 'Sign in to continue'
            : response.status === 403
              ? 'Access is not allowed. Check your membership and verified email.'
              : response.status === 429
                ? 'Too many attempts. Please try again later.'
                : response.status >= 500
                  ? 'Organizations temporarily unavailable'
                  : 'Request could not be completed. Check your input.';
      return NextResponse.json({ message: safe }, { status: response.status, headers: outgoing });
    }
    if ('privateDocument' in route && route.privateDocument) {
      const bytes = await response.arrayBuffer();
      if (
        response.headers.get('content-type')?.split(';')[0] !== 'image/png' ||
        bytes.byteLength > 2097152
      )
        throw new Error('Invalid private document');
      outgoing.set('Content-Type', 'image/png');
      outgoing.set('Content-Disposition', 'attachment; filename="verification.png"');
      outgoing.set('Cache-Control', 'private, no-store');
      outgoing.set('X-Content-Type-Options', 'nosniff');
      outgoing.set('Content-Security-Policy', "default-src 'none'; sandbox");
      return new NextResponse(bytes, { headers: outgoing });
    }
    if (route.logo) {
      const bytes = await response.arrayBuffer();
      if (
        response.headers.get('content-type')?.split(';')[0] !== 'image/png' ||
        bytes.byteLength > (route.path.startsWith('platform/events/') ? 700 * 1024 : 524288)
      )
        throw new Error('Invalid image');
      outgoing.set('Content-Type', 'image/png');
      outgoing.set('X-Content-Type-Options', 'nosniff');
      return new NextResponse(bytes, { headers: outgoing });
    }
    const data = route.schema.parse(await response.json());
    return NextResponse.json(data, { status: response.status, headers: outgoing });
  } catch {
    return failure(502, 'Organizations temporarily unavailable. Please try again.');
  }
}

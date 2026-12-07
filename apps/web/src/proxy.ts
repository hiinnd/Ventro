import { NextResponse } from 'next/server';
import type { NextRequest } from 'next/server';
import { pageFromSlug } from './lib/marketing/site';
import { isAuthPage } from './lib/auth/routes';
import { readServerSession } from './lib/auth/server';
import { authApiUrl } from './lib/auth/server';
import { authCookieHeader } from './lib/auth/routes';
import { workspacePage } from './lib/organizations/routes';
import { readCertificateVerification, readPublicPassport } from './lib/certificates/public';
import {
  engagementRoomInfoSchema,
  hasOrganizationPermission,
  organizationSchema,
} from '@ventro/types';

// Reject before rendering so the app's loading boundary cannot stream HTTP 200.
export async function proxy(request: NextRequest) {
  const path = request.nextUrl.pathname;
  if ((path === '/dev' || path.startsWith('/dev/')) && process.env.NODE_ENV !== 'development') {
    return new NextResponse('Not Found', {
      status: 404,
      headers: { 'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex' },
    });
  }
  if (path === '/') return NextResponse.redirect(new URL('/en', request.url), 308);
  const headers = new Headers(request.headers);
  headers.delete('x-ventro-locale');
  const locale = path.match(/^\/(en|ar)(?:\/|$)/)?.[1];
  const slug = path.split('/').filter(Boolean).slice(1);
  const authPage = slug.length === 1 && isAuthPage(slug[0]!) ? slug[0] : undefined;
  const workspace = workspacePage(slug);
  const publicEvents =
    slug[0] === 'events' &&
    (slug.length === 1 || (slug.length === 2 && /^[a-z0-9-]{1,120}$/.test(slug[1]!)));
  const publicOrganization =
    slug[0] === 'organizers' &&
    slug.length === 2 &&
    /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug[1]!) &&
    slug[1]!.length <= 80;
  if (locale && publicOrganization) {
    try {
      const result = await fetch(
        new URL('/api/v1/public/organizations/' + slug[1], authApiUrl('session')),
        { cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(6000) },
      );
      if (!result.ok)
        return new NextResponse(
          result.status === 404 ? 'Not Found' : 'Organization temporarily unavailable',
          { status: result.status === 404 ? 404 : 503, headers: { 'Cache-Control': 'no-store' } },
        );
    } catch {
      return new NextResponse('Organization temporarily unavailable', {
        status: 503,
        headers: { 'Cache-Control': 'no-store' },
      });
    }
  }
  const liveEventRoom =
    slug[0] === 'events' &&
    slug.length === 3 &&
    /^[a-z0-9-]{1,120}$/.test(slug[1]!) &&
    slug[2] === 'live';
  const presenterEventRoom =
    slug[0] === 'events' &&
    slug.length === 3 &&
    /^[a-z0-9-]{1,120}$/.test(slug[1]!) &&
    slug[2] === 'presenter';
  const registrationsPage =
    slug[0] === 'registrations' &&
    (slug.length === 1 || (slug.length === 2 && slug[1] === 'confirmation'));
  const guestTicketPage =
    slug[0] === 'guest-tickets' &&
    slug.length === 2 &&
    /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(slug[1]!);
  const confirmationPage =
    slug.length === 2 && slug[0] === 'registrations' && slug[1] === 'confirmation';
  const protectedRegistrations = registrationsPage && !confirmationPage;
  const ticketsPage = slug.length === 1 && slug[0] === 'tickets';
  const certificatesPage = slug.length === 1 && slug[0] === 'certificates';
  const publicCertificate =
    slug[0] === 'certificates' &&
    slug.length === 3 &&
    slug[1] === 'verify' &&
    /^[a-f0-9-]{36}$/.test(slug[2]!);
  const publicPassport =
    slug[0] === 'passports' && slug.length === 2 && /^[a-z0-9-]{1,80}$/.test(slug[1]!);
  if (locale && (publicPassport || publicCertificate)) {
    const proof = publicPassport
      ? await readPublicPassport(slug[1]!, request.nextUrl.searchParams)
      : await readCertificateVerification(slug[2]!);
    if (proof.status !== 200)
      return new NextResponse(
        proof.status === 404
          ? 'Not Found'
          : locale === 'ar'
            ? 'التحقق غير متاح مؤقتًا.'
            : 'Verification temporarily unavailable.',
        {
          status: proof.status,
          headers: { 'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex' },
        },
      );
  }
  if (
    locale &&
    !pageFromSlug(slug) &&
    !publicEvents &&
    !publicOrganization &&
    !liveEventRoom &&
    !presenterEventRoom &&
    !registrationsPage &&
    !ticketsPage &&
    !guestTicketPage &&
    !certificatesPage &&
    !publicCertificate &&
    !publicPassport &&
    !authPage &&
    !workspace
  )
    return new NextResponse('Not Found', { status: 404, headers: { 'Cache-Control': 'no-store' } });
  if (locale) headers.set('x-ventro-locale', locale);
  if (
    locale &&
    (authPage === 'account' ||
      workspace ||
      protectedRegistrations ||
      ticketsPage ||
      certificatesPage ||
      liveEventRoom ||
      presenterEventRoom)
  ) {
    try {
      const result = await readServerSession(request.headers.get('cookie'));
      if (!result.session) {
        const url = new URL('/' + locale + '/login', request.url);
        url.searchParams.set(
          'next',
          workspace ||
            protectedRegistrations ||
            ticketsPage ||
            certificatesPage ||
            liveEventRoom ||
            presenterEventRoom
            ? path
            : '/' + locale + '/account',
        );
        const response = NextResponse.redirect(url);
        response.headers.set('Cache-Control', 'no-store');
        for (const cookie of result.cookies) response.headers.append('Set-Cookie', cookie);
        return response;
      }
      if (workspace === 'platform' && result.session.user.platformRole !== 'PLATFORM_ADMIN')
        return new NextResponse(locale === 'ar' ? 'الوصول غير مسموح.' : 'Access is not allowed.', {
          status: 403,
          headers: { 'Cache-Control': 'no-store' },
        });
      if (liveEventRoom || presenterEventRoom) {
        const url = new URL('/api/v1/engagement/rooms/' + slug[1], authApiUrl('session'));
        url.searchParams.set('view', presenterEventRoom ? 'presenter' : 'participant');
        const room = await fetch(url, {
          headers: { Cookie: authCookieHeader(request.headers.get('cookie')) },
          cache: 'no-store',
          redirect: 'error',
          signal: AbortSignal.timeout(6000),
        });
        if ([401, 403, 404].includes(room.status))
          return new NextResponse(
            locale === 'ar'
              ? 'الغرفة غير متاحة لهذا الحساب.'
              : 'Room is unavailable for this account.',
            {
              status: room.status === 404 ? 404 : 403,
              headers: { 'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex' },
            },
          );
        if (!room.ok) throw new Error('Live room unavailable');
        engagementRoomInfoSchema.parse(await room.json());
      }
      if (workspace === 'team' || workspace === 'settings' || workspace === 'dashboard') {
        const upstream = await fetch(
          new URL('/api/v1/organizations/' + slug[1], authApiUrl('session')),
          {
            headers: { Cookie: authCookieHeader(request.headers.get('cookie')) },
            cache: 'no-store',
            redirect: 'error',
            signal: AbortSignal.timeout(6000),
          },
        );
        if (upstream.status === 403 || upstream.status === 401)
          return new NextResponse(
            locale === 'ar'
              ? 'الوصول غير مسموح. تحقق من عضويتك وبريدك.'
              : 'Access is not allowed. Check your membership and email verification.',
            { status: 403, headers: { 'Cache-Control': 'no-store' } },
          );
        if (!upstream.ok) throw new Error('Organization unavailable');
        const org = organizationSchema.parse(await upstream.json());
        if (
          workspace === 'dashboard' &&
          !hasOrganizationPermission(org.role, 'dashboard:read') &&
          !(
            hasOrganizationPermission(org.role, 'checkin:read') &&
            (!slug[3] || slug[3] === 'attendees')
          )
        )
          return new NextResponse(
            locale === 'ar' ? 'الوصول للمنظّمين فقط.' : 'Organizer access is required.',
            { status: 403, headers: { 'Cache-Control': 'no-store' } },
          );
        if (workspace === 'team' && !hasOrganizationPermission(org.role, 'team:read'))
          return new NextResponse(
            locale === 'ar' ? 'الوصول غير مسموح.' : 'Access is not allowed.',
            { status: 403, headers: { 'Cache-Control': 'no-store' } },
          );
      }
    } catch {
      return new NextResponse(
        locale === 'ar'
          ? 'الحساب غير متاح مؤقتًا. يرجى المحاولة مجددًا.'
          : 'Account temporarily unavailable. Please try again.',
        {
          status: 503,
          headers: { 'Cache-Control': 'no-store', 'Content-Type': 'text/plain; charset=utf-8' },
        },
      );
    }
  }
  const response = NextResponse.next({ request: { headers } });
  if (publicPassport || publicCertificate) response.headers.set('Cache-Control', 'no-store');
  if (
    authPage ||
    workspace ||
    registrationsPage ||
    guestTicketPage ||
    ticketsPage ||
    certificatesPage ||
    liveEventRoom ||
    presenterEventRoom
  ) {
    response.headers.set('Cache-Control', 'no-store');
    response.headers.set('X-Robots-Tag', 'noindex');
  }
  return response;
}

export const config = { matcher: ['/', '/en/:path*', '/ar/:path*', '/dev/:path*'] };

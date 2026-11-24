import Link from 'next/link';
import { cookies } from 'next/headers';
import { notFound } from 'next/navigation';
import { registrationLookupSchema } from '@ventro/types';
import { authApiUrl } from '../../../../lib/auth/server';
import { authCookieHeader } from '../../../../lib/auth/routes';
export default async function Page({
  params,
  searchParams,
}: {
  params: Promise<{ locale: 'en' | 'ar' }>;
  searchParams: Promise<{
    id?: string;
    email?: string;
    type?: string;
    event?: string;
    token?: string;
  }>;
}) {
  const [{ locale }, { id, email, token }] = await Promise.all([params, searchParams]);
  const ar = locale === 'ar';
  if (!id || !/^[a-f0-9-]{36}$/.test(id)) notFound();
  const url = new URL('/api/v1/registrations/' + id + '/receipt', authApiUrl('session'));
  if (token) url.searchParams.set('token', token);
  const receipt = await fetch(url, {
    headers: { Cookie: authCookieHeader((await cookies()).toString()) },
    cache: 'no-store',
    redirect: 'error',
    signal: AbortSignal.timeout(6000),
  });
  if (receipt.status === 403 || receipt.status === 404) notFound();
  if (!receipt.ok) throw new Error('Registration temporarily unavailable');
  const record = registrationLookupSchema.parse(await receipt.json());
  const cancelled = record.status === 'CANCELLED';
  const event = record.eventSlug as string;
  const guest = record.registrationType === 'GUEST';
  const eventSlug = event && /^[a-z0-9-]{1,120}$/.test(event) ? event : undefined;
  return (
    <main className="container py-20">
      <p className="dash-eyebrow">VENTRO / REGISTRATION</p>
      <h1>
        {cancelled
          ? ar
            ? 'أُلغي تسجيلك'
            : 'Your registration is cancelled'
          : ar
            ? 'تم تأكيد تسجيلك'
            : 'Your registration is confirmed'}
      </h1>
      <p>
        {ar ? 'احتفظ برقم التأكيد للرجوع إليه: ' : 'Keep this confirmation reference: '}
        <code>{id ?? '—'}</code>
      </p>
      <p>
        {cancelled
          ? ar
            ? 'أُلغي هذا التسجيل. لا يمكن استخدام تذكرته للدخول.'
            : 'This registration is cancelled. Its ticket cannot be used for entry.'
          : email === '1'
            ? guest
              ? ar
                ? 'تمت جدولة رسالة التذكرة ورمز QR لبريدك الإلكتروني. احتفظ بالرسالة عند وصولها لإبراز الرمز عند الدخول.'
                : 'Your ticket email and QR code are queued for delivery. Keep the message when it arrives to present the code at check-in.'
              : ar
                ? 'تمت جدولة رسالة التأكيد لبريد حسابك. يمكنك أيضًا عرض تذكرتك من تذاكري.'
                : 'Your confirmation email is queued for delivery. You can also view your ticket in My tickets.'
            : ar
              ? 'تذكرتك جاهزة الآن في حسابك ضمن تذاكري.'
              : 'Your ticket is now ready in your account under My tickets.'}
      </p>
      <div className="flex flex-wrap gap-3">
        {guest ? (
          <Link
            className="ui-button"
            href={'/' + locale + '/events' + (cancelled ? '' : '/' + (eventSlug ?? ''))}
          >
            {cancelled
              ? ar
                ? 'استكشف الفعاليات'
                : 'Explore events'
              : ar
                ? 'العودة إلى الفعالية'
                : 'Return to event'}
          </Link>
        ) : (
          <Link className="ui-button" href={'/' + locale + '/tickets'}>
            {ar ? 'عرض تذاكري وQR' : 'View my ticket and QR'}
          </Link>
        )}
        {!guest && (
          <Link className="ui-button ui-button-secondary" href={'/' + locale + '/registrations'}>
            {ar ? 'عرض تسجيلاتي' : 'View my registrations'}
          </Link>
        )}
      </div>
    </main>
  );
}

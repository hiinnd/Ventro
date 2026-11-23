import { notFound } from 'next/navigation';
import { eventSchema } from '@ventro/types';
import { PublicEventDetail } from '../../../../components/events/public-events';
import { authApiUrl } from '../../../../lib/auth/server';
export const dynamic = 'force-dynamic';
export default async function Page({
  params,
}: {
  params: Promise<{ locale: 'en' | 'ar'; slug: string }>;
}) {
  const { locale, slug } = await params;
  {
    const r = await fetch(new URL('/api/v1/events/' + slug, authApiUrl('session')), {
      cache: 'no-store',
      redirect: 'error',
      signal: AbortSignal.timeout(6000),
    });
    if (r.status === 404) return notFound();
    if (!r.ok) throw new Error('Event temporarily unavailable');
    return <PublicEventDetail locale={locale} event={eventSchema.parse(await r.json())} />;
  }
}

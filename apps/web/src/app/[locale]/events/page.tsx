import { eventListSchema, type Event } from '@ventro/types';
import { PublicEvents } from '../../../components/events/public-events';
import { authApiUrl } from '../../../lib/auth/server';
export const dynamic = 'force-dynamic';
export default async function Page({ params }: { params: Promise<{ locale: 'en' | 'ar' }> }) {
  const { locale } = await params;
  const items: Event[] = [];
  {
    const url = new URL('/api/v1/events', authApiUrl('session'));
    for (let page = 1; ; page++) {
      url.searchParams.set('page', String(page));
      const r = await fetch(url, {
        cache: 'no-store',
        redirect: 'error',
        signal: AbortSignal.timeout(6000),
      });
      if (!r.ok) throw new Error('Events temporarily unavailable');
      const result = eventListSchema.parse(await r.json());
      items.push(...result.items);
      if (!result.items.length || items.length >= result.total) break;
    }
  }
  return <PublicEvents locale={locale} events={items} />;
}

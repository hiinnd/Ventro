import { notFound } from 'next/navigation';
import { readEngagementRoom } from '../../../../../lib/engagement/server';
import { PresenterResults } from '../../../../../components/engagement/presenter-results';

export const dynamic = 'force-dynamic';

export default async function Page({
  params,
}: {
  params: Promise<{ locale: 'en' | 'ar'; slug: string }>;
}) {
  const { locale, slug } = await params;
  const event = await readEngagementRoom(slug, 'presenter');
  if (!event) notFound();
  return <PresenterResults key={event.id} locale={locale} eventId={event.id} title={event.title} />;
}

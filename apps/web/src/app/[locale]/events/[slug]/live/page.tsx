import { notFound } from 'next/navigation';
import { readEngagementRoom } from '../../../../../lib/engagement/server';
import { LiveRoom } from '../../../../../components/engagement/live-room';
export const dynamic = 'force-dynamic';
export default async function Page({
  params,
}: {
  params: Promise<{ locale: 'en' | 'ar'; slug: string }>;
}) {
  const { locale, slug } = await params;
  const event = await readEngagementRoom(slug, 'participant');
  if (!event) notFound();
  return <LiveRoom key={event.id} locale={locale} eventId={event.id} title={event.title} />;
}

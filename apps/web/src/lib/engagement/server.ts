import { headers } from 'next/headers';
import { engagementRoomInfoSchema, type EngagementView } from '@ventro/types';
import { authApiUrl } from '../auth/server';
import { authCookieHeader } from '../auth/routes';

export async function readEngagementRoom(slug: string, view: EngagementView) {
  const url = new URL(
    '/api/v1/engagement/rooms/' + encodeURIComponent(slug),
    authApiUrl('session'),
  );
  url.searchParams.set('view', view);
  const incoming = await headers();
  const response = await fetch(url, {
    headers: { Cookie: authCookieHeader(incoming.get('cookie')) },
    cache: 'no-store',
    redirect: 'error',
    signal: AbortSignal.timeout(6000),
  });
  if ([401, 403, 404].includes(response.status)) return null;
  if (!response.ok) throw new Error('Live room temporarily unavailable');
  return engagementRoomInfoSchema.parse(await response.json());
}

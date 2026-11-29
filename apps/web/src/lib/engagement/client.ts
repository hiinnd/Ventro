import type { z } from 'zod';
export class EngagementFailure extends Error {
  constructor(readonly status: number) {
    super('Engagement request was not accepted');
  }
}
export async function engagementRequest<T>(
  path: string,
  schema: z.ZodType<T>,
  body?: object,
  signal?: AbortSignal,
): Promise<T> {
  const response = await fetch('/api/engagement/' + path, {
    method: body ? 'POST' : 'GET',
    credentials: 'same-origin',
    cache: 'no-store',
    signal,
    headers: body ? { 'Content-Type': 'application/json', 'X-Ventro-CSRF': '1' } : undefined,
    body: body ? JSON.stringify(body) : undefined,
  });
  if (!response.ok) throw new EngagementFailure(response.status);
  return schema.parse(await response.json());
}

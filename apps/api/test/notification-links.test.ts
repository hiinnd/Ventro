import { createRequire } from 'node:module';
import { describe, expect, it } from 'vitest';

const compiled = createRequire(import.meta.url);
const { NotificationsService } = compiled(
  '../dist/organizations/notifications.service.js',
) as typeof import('../dist/organizations/notifications.service.js');

describe('administrator event notification links', () => {
  it('keeps new and historical event links scoped while discarding external URLs', async () => {
    const eventId = '62558231-0b7b-4074-b22a-29308af7e707';
    const rows = [
      '/en/platform?eventId=' + eventId,
      '/ar/platform',
      'https://attacker.example/steal',
    ].map((actionUrl, index) => ({
      id: String(index),
      organizationId: null,
      eventId,
      kind: 'EVENT_UPDATED',
      title: 'Event published',
      body: 'Sample event',
      actionUrl,
      readAt: null,
      emailedAt: null,
      createdAt: new Date(),
    }));
    const service = new NotificationsService({
      withVerifiedActor: async (_auth: unknown, operation: (tx: unknown) => Promise<unknown>) =>
        operation({
          notification: {
            findMany: async () => rows,
            count: async () => rows.length,
          },
        }),
    } as never);
    const result = await service.list({ user: { id: eventId } } as never, {
      limit: 25,
      filter: 'ALL',
    } as never);
    expect(result.items.map((row) => row.actionUrl)).toEqual([
      '/en/platform?eventId=' + eventId,
      '/ar/platform?eventId=' + eventId,
      '',
    ]);
  });
});

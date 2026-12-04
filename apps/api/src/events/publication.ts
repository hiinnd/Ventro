import { BadRequestException } from '@nestjs/common';
import type { Prisma } from '../generated/prisma/client';

export const publicationInclude = {
  category: { select: { name: true } },
  media: { where: { kind: 'COVER' as const }, select: { digest: true } },
  speakers: { orderBy: { position: 'asc' as const } },
  sessions: { orderBy: { position: 'asc' as const } },
} satisfies Prisma.EventInclude;
export type PublicationRow = Prisma.EventGetPayload<{ include: typeof publicationInclude }>;

// Shared by submission and the administrator's final publication transaction.
export function validateEventPublication(row: PublicationRow) {
  if (
    !row.title.trim() ||
    !row.description.trim() ||
    !row.categoryId ||
    !row.startsAt ||
    !row.endsAt
  )
    throw new BadRequestException(
      'Complete title, description, category and schedule before publishing',
    );
  if (row.locationType === 'VENUE' && !row.venue.trim())
    throw new BadRequestException('A venue is required');
  if (row.locationType === 'ONLINE' && !row.onlineUrl.trim())
    throw new BadRequestException('A secure online URL is required');
  if (
    row.endsAt <= row.startsAt ||
    (row.registrationDeadline && row.registrationDeadline > row.startsAt)
  )
    throw new BadRequestException('Invalid event schedule or registration deadline');
  const ordered = [...row.sessions].sort((a, b) => +a.startsAt - +b.startsAt);
  for (let index = 0; index < ordered.length; index++) {
    const session = ordered[index]!;
    if (
      !session.title.trim() ||
      session.endsAt <= session.startsAt ||
      session.startsAt < row.startsAt ||
      session.endsAt > row.endsAt ||
      (index && session.startsAt < ordered[index - 1]!.endsAt)
    )
      throw new BadRequestException(
        'Agenda sessions must be non-overlapping and within the event schedule',
      );
  }
}

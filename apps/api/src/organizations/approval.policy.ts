import type { Prisma } from '../generated/prisma/client';

export const approvedStatuses = ['APPROVED'] as const;
export const organizationPublicationWhere = {
  archivedAt: null,
  approvalStatus: { in: [...approvedStatuses] },
} satisfies Prisma.OrganizationWhereInput;
export const approvedPublicationWhere = {
  status: 'PUBLISHED',
  moderationBlockedAt: null,
  organization: organizationPublicationWhere,
} satisfies Prisma.EventWhereInput;

export const approvalReviewView = (row: {
  approvalVersion: number;
  approvalRequestedAt: Date | null;
  approvalReviewedAt: Date | null;
  approvalReason: string;
}) => ({
  version: row.approvalVersion,
  requestedAt: row.approvalRequestedAt?.toISOString() ?? null,
  reviewedAt: row.approvalReviewedAt?.toISOString() ?? null,
  reason: row.approvalReason,
});

export const approvalSelect = {
  approvalStatus: true,
  approvalVersion: true,
  approvalRequestedAt: true,
  approvalReviewedAt: true,
  approvalReason: true,
} as const;

export async function invalidateOrganizationApproval(
  tx: Prisma.TransactionClient,
  id: string,
  actorId: string,
) {
  const row = await tx.organization.findUniqueOrThrow({
    where: { id },
    select: { approvalStatus: true, approvalVersion: true },
  });
  await tx.organization.update({
    where: { id },
    data: {
      approvalStatus: ['SUSPENDED', 'INFORMATION_REQUIRED', 'REJECTED'].includes(row.approvalStatus)
        ? row.approvalStatus
        : 'NOT_SUBMITTED',
      approvalVersion: { increment: 1 },
      // Preserve the documented decision and reviewer, especially suspension.
    },
  });
  await tx.auditLog.create({
    data: {
      actorId,
      organizationId: id,
      action: 'ORGANIZATION_APPROVAL_INVALIDATED',
      metadata: { version: row.approvalVersion, nextVersion: row.approvalVersion + 1 },
    },
  });
}

// Call only for an actual change under the organization/event mutation locks.
// Historical approval columns are never changed by publication or content edits.
export async function notifyPublishedEventChange(
  tx: Prisma.TransactionClient,
  id: string,
  actorId: string,
  action: 'PUBLISHED' | 'UPDATED' = 'UPDATED',
) {
  const event = await tx.event.findUniqueOrThrow({
    where: { id },
    select: { status: true, title: true, organizationId: true },
  });
  if (event.status !== 'PUBLISHED') return null;
  const audit = await tx.auditLog.create({
    data: {
      actorId,
      organizationId: event.organizationId,
      action: 'EVENT_' + action,
      metadata: { eventId: id },
    },
  });
  const administrators = await tx.user.findMany({
    where: { platformRole: 'PLATFORM_ADMIN', status: 'ACTIVE', emailVerifiedAt: { not: null } },
    select: { id: true, locale: true },
  });
  for (const user of administrators) {
    const ar = user.locale === 'ar';
    const dedupeKey = 'event:' + audit.id + ':' + user.id;
    await tx.notification.upsert({
      where: { dedupeKey },
      update: {},
      create: {
        userId: user.id,
        organizationId: event.organizationId,
        eventId: id,
        kind: 'EVENT_UPDATED',
        title:
          action === 'PUBLISHED'
            ? ar
              ? 'تم نشر فعالية'
              : 'Event published'
            : ar
              ? 'تم تحديث فعالية منشورة'
              : 'Published event updated',
        body: event.title,
        actionUrl: '/' + (ar ? 'ar' : 'en') + '/platform?eventId=' + id,
        dedupeKey,
      },
    });
  }
  return audit.id;
}

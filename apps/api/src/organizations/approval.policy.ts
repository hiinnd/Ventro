import type { Prisma } from '../generated/prisma/client';

export const approvedStatuses = ['APPROVED'] as const;
export const organizationPublicationWhere = {
  archivedAt: null,
  approvalStatus: { in: [...approvedStatuses] },
} satisfies Prisma.OrganizationWhereInput;
export const approvedPublicationWhere = {
  status: 'PUBLISHED',
  approvalStatus: { in: [...approvedStatuses] },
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
  if (row.approvalStatus === 'NOT_SUBMITTED') return;
  await tx.organization.update({
    where: { id },
    data: {
      approvalStatus: 'NOT_SUBMITTED',
      approvalVersion: { increment: 1 },
      approvalRequestedAt: null,
      approvalRequestedById: null,
      approvalReviewedAt: null,
      approvalReviewedById: null,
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

// Called only under the existing organization/event mutation locks. Approval
// of one revision must never authorize a later participant-facing revision.
export async function invalidateEventApproval(
  tx: Prisma.TransactionClient,
  id: string,
  actorId: string,
) {
  const event = await tx.event.findUniqueOrThrow({
    where: { id },
    select: { approvalStatus: true, status: true, approvalVersion: true, organizationId: true },
  });
  if (event.approvalStatus === 'NOT_SUBMITTED') return false;
  await tx.event.update({
    where: { id },
    data: {
      approvalStatus: 'NOT_SUBMITTED',
      approvalVersion: { increment: 1 },
      approvalRequestedAt: null,
      approvalRequestedById: null,
      approvalReviewedAt: null,
      approvalReviewedById: null,
      ...(event.status === 'PUBLISHED' ? { status: 'UNPUBLISHED' } : {}),
    },
  });
  await tx.auditLog.create({
    data: {
      actorId,
      organizationId: event.organizationId,
      action: 'EVENT_APPROVAL_INVALIDATED',
      metadata: {
        eventId: id,
        version: event.approvalVersion,
        nextVersion: event.approvalVersion + 1,
      },
    },
  });
  return true;
}

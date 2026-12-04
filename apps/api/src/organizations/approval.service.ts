import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { PrismaService } from '../database/prisma.service';
import { AuthService, type AuthContext } from '../auth/auth.service';
import { AuditService, type AuditContext } from '../auth/audit.service';
import { EmailService } from '../auth/email.service';
import { BillingService } from '../billing/billing.service';
import type { Prisma } from '../generated/prisma/client';
import { publicationInclude, validateEventPublication } from '../events/publication';
import { registrationSchemaIssue } from '@ventro/types';
import { approvalReviewView, approvedStatuses } from './approval.policy';
import type { ApprovalDecisionDto } from './approval.dto';

@Injectable()
export class ApprovalService {
  constructor(
    private readonly db: PrismaService,
    private readonly auth: AuthService,
    private readonly audit: AuditService,
    private readonly emails: EmailService,
    private readonly billing: BillingService,
  ) {}

  private async notify(
    tx: Prisma.TransactionClient,
    target: 'ORGANIZATION' | 'EVENT',
    id: string,
    organizationId: string,
    version: number,
    status: 'PENDING' | 'APPROVED' | 'REJECTED',
    title: string,
    reason?: string,
  ) {
    const recipients = await tx.user.findMany({
      where: {
        status: 'ACTIVE',
        emailVerifiedAt: { not: null },
        ...(status === 'PENDING'
          ? { platformRole: 'PLATFORM_ADMIN' as const }
          : {
              memberships: { some: { organizationId, role: 'OWNER' } },
            }),
      },
      select: { id: true, name: true, email: true, locale: true },
    });
    for (const recipient of recipients)
      await this.emails.enqueueApproval(tx, recipient, {
        target,
        targetId: id,
        organizationId,
        version,
        status,
        title,
        reason,
        recipientRole: status === 'PENDING' ? 'ADMIN' : 'ORGANIZER',
      });
  }

  requestOrganization(auth: AuthContext, id: string, context: AuditContext) {
    return this.db.$transaction(async (tx) => {
      await this.auth.requireSession(tx, auth, true);
      await tx.$queryRaw`SELECT "id" FROM "Organization" WHERE "id"=${id}::uuid FOR UPDATE`;
      const row = await tx.organization.findFirst({
        where: { id, archivedAt: null, members: { some: { userId: auth.user.id, role: 'OWNER' } } },
      });
      if (!row) throw new ForbiddenException('Only an organization owner can request review');
      if (row.approvalStatus === 'PENDING' || row.approvalStatus === 'APPROVED')
        return { approvalStatus: row.approvalStatus, approvalReview: approvalReviewView(row) };
      if (row.description.trim().length < 20 || !row.contactEmail.trim() || !row.website.trim())
        throw new BadRequestException(
          'Complete the organization description, public website and contact email before requesting review',
        );
      const saved = await tx.organization.update({
        where: { id },
        data: {
          approvalStatus: 'PENDING',
          approvalVersion: { increment: 1 },
          approvalRequestedAt: new Date(),
          approvalRequestedById: auth.user.id,
          approvalReviewedAt: null,
          approvalReviewedById: null,
          approvalReason: '',
        },
      });
      await this.notify(tx, 'ORGANIZATION', id, id, saved.approvalVersion, 'PENDING', saved.name);
      await this.audit.write(
        'ORGANIZATION_APPROVAL_REQUESTED',
        auth.user.id,
        context,
        { version: saved.approvalVersion },
        tx,
        id,
      );
      return { approvalStatus: saved.approvalStatus, approvalReview: approvalReviewView(saved) };
    });
  }

  // The caller holds the live actor, organization and event mutation locks.
  async requestEvent(
    tx: Prisma.TransactionClient,
    auth: AuthContext,
    organizationId: string,
    id: string,
    context: AuditContext,
  ) {
    const org = await tx.organization.findUniqueOrThrow({ where: { id: organizationId } });
    if (!approvedStatuses.some((status) => status === org.approvalStatus) || org.archivedAt)
      throw new ConflictException('The organization must be approved before submitting events');
    const row = await tx.event.findFirst({
      where: { id, organizationId },
      include: publicationInclude,
    });
    if (!row) throw new NotFoundException('Event not found');
    if (row.moderationBlockedAt || row.status === 'CANCELLED')
      throw new ConflictException('This event cannot be submitted for review');
    if (
      row.approvalStatus === 'PENDING' ||
      (row.status === 'PUBLISHED' && row.approvalStatus === 'APPROVED')
    )
      return;
    validateEventPublication(row);
    const form = await tx.registrationForm.findUnique({
      where: { eventId: id },
      include: { fields: true },
    });
    if (form) {
      const issue = registrationSchemaIssue(form.fields);
      if (issue) throw new BadRequestException(issue);
    }
    await tx.registrationForm.upsert({
      where: { eventId: id },
      create: { eventId: id, status: 'PUBLISHED' },
      update: { status: 'PUBLISHED' },
    });
    const saved = await tx.event.update({
      where: { id },
      data: {
        approvalStatus: 'PENDING',
        approvalVersion: { increment: 1 },
        approvalRequestedAt: new Date(),
        approvalRequestedById: auth.user.id,
        approvalReviewedAt: null,
        approvalReviewedById: null,
        approvalReason: '',
        ...(row.status === 'PUBLISHED' ? { status: 'UNPUBLISHED' } : {}),
      },
    });
    await this.notify(
      tx,
      'EVENT',
      id,
      organizationId,
      saved.approvalVersion,
      'PENDING',
      saved.title,
    );
    await this.audit.write(
      'EVENT_APPROVAL_REQUESTED',
      auth.user.id,
      context,
      { eventId: id, version: saved.approvalVersion },
      tx,
      organizationId,
    );
  }

  review(
    auth: AuthContext,
    target: 'ORGANIZATION' | 'EVENT',
    id: string,
    input: ApprovalDecisionDto,
    context: AuditContext,
  ) {
    return this.db.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT 1 AS locked FROM pg_advisory_xact_lock(9072026)`;
      const actor = await this.auth.requireSession(tx, auth, true);
      if (actor.user.platformRole !== 'PLATFORM_ADMIN')
        throw new ForbiddenException('Access is not allowed');
      const event =
        target === 'EVENT'
          ? await tx.event.findUnique({ where: { id }, select: { organizationId: true } })
          : null;
      if (target === 'EVENT' && !event) throw new NotFoundException('Event not found');
      const organizationId = event?.organizationId ?? id;
      await tx.$queryRaw`SELECT "id" FROM "Organization" WHERE "id"=${organizationId}::uuid FOR UPDATE`;
      if (target === 'EVENT')
        await tx.$queryRaw`SELECT "id" FROM "Event" WHERE "id"=${id}::uuid FOR UPDATE`;
      const org = await tx.organization.findUnique({ where: { id: organizationId } });
      if (!org || org.archivedAt) throw new ConflictException('Organization is unavailable');
      const row =
        target === 'ORGANIZATION'
          ? org
          : await tx.event.findUniqueOrThrow({ where: { id }, include: publicationInclude });
      if (row.approvalStatus !== 'PENDING' || row.approvalVersion !== input.version)
        throw new ConflictException('The review request has changed. Reload before deciding.');
      const status = input.decision === 'APPROVE' ? ('APPROVED' as const) : ('REJECTED' as const);
      const data = {
        approvalStatus: status,
        approvalReviewedAt: new Date(),
        approvalReviewedById: actor.user.id,
        approvalReason: input.reason,
      };
      if (target === 'ORGANIZATION') await tx.organization.update({ where: { id }, data });
      else {
        const current = await tx.event.findUniqueOrThrow({
          where: { id },
          include: publicationInclude,
        });
        if (current.status === 'CANCELLED' || current.moderationBlockedAt)
          throw new ConflictException('Event is unavailable');
        if (status === 'APPROVED') {
          if (!approvedStatuses.some((value) => value === org.approvalStatus))
            throw new ConflictException('Approve the organization first');
          validateEventPublication(current);
          await this.billing.assertPublish(tx, organizationId);
        }
        await tx.event.update({
          where: { id },
          data: {
            ...data,
            ...(status === 'APPROVED' ? { status: 'PUBLISHED', publishedAt: new Date() } : {}),
          },
        });
        if (status === 'APPROVED' && current.publishedAt)
          await this.emails.enqueueCampaign(
            tx,
            id,
            'EVENT_UPDATED',
            'approval-' + current.approvalVersion,
          );
      }
      const title =
        target === 'ORGANIZATION'
          ? org.name
          : (await tx.event.findUniqueOrThrow({ where: { id }, select: { title: true } })).title;
      await this.notify(
        tx,
        target,
        id,
        organizationId,
        row.approvalVersion,
        status,
        title,
        input.reason,
      );
      await this.audit.write(
        target + '_APPROVAL_' + status,
        actor.user.id,
        context,
        { targetId: id, version: row.approvalVersion, reason: input.reason },
        tx,
        organizationId,
      );
      return { approvalStatus: status };
    });
  }
}

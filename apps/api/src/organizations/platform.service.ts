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
import { ApprovalService } from './approval.service';
import type { Prisma } from '../generated/prisma/client';
import { BillingService } from '../billing/billing.service';
import { ConfigService } from '@nestjs/config';
import type { Environment } from '../config/environment';
import { effectivePlan } from '../billing/billing.policy';
import { approvalSelect, approvedPublicationWhere } from './approval.policy';
import type {
  AccountStatusDto,
  ModerationDto,
  OrganizationStatusDto,
  PlatformQuery,
  ReportReviewDto,
  SubscriptionDto,
  SupportReviewDto,
} from './platform.dto';

const userSelect = {
  id: true,
  email: true,
  name: true,
  status: true,
  platformRole: true,
  emailVerifiedAt: true,
  createdAt: true,
} as const;
const paging = (q: PlatformQuery) => ({ take: 25, skip: (q.page - 1) * 25 });
const orderBy = [{ createdAt: 'desc' as const }, { id: 'asc' as const }];
@Injectable()
export class PlatformService {
  constructor(
    private readonly db: PrismaService,
    private readonly auth: AuthService,
    private readonly audit: AuditService,
    private readonly billing: BillingService,
    private readonly config: ConfigService<Environment, true>,
    private readonly emails: EmailService,
    private readonly approvals: ApprovalService,
  ) {}
  private admin<T>(
    auth: AuthContext,
    write: boolean,
    operation: (tx: Prisma.TransactionClient) => Promise<T>,
  ) {
    return this.db.$transaction(async (tx) => {
      // Serialize platform mutations before actor locks, including competing account disables.
      if (write) await tx.$queryRaw`SELECT 1 AS locked FROM pg_advisory_xact_lock(9072026)`;
      const actor = await this.auth.requireSession(tx, auth, true);
      if (actor.user.platformRole !== 'PLATFORM_ADMIN')
        throw new ForbiddenException('Access is not allowed');
      return operation(tx);
    });
  }
  stats(auth: AuthContext) {
    return this.admin(auth, false, async (tx) => {
      const users = await tx.user.count();
      const activeUsers = await tx.user.count({ where: { status: 'ACTIVE' } });
      const organizations = await tx.organization.count({ where: { archivedAt: null } });
      const publishedEvents = await tx.event.count({
        where: approvedPublicationWhere,
      });
      const registrations = await tx.registration.count({ where: { status: 'CONFIRMED' } });
      const checkIns = await tx.checkIn.count();
      const openReports = await tx.contentReport.count({
        where: { state: { in: ['OPEN', 'IN_REVIEW'] } },
      });
      const openSupport = await tx.supportRequest.count({
        where: { state: { in: ['OPEN', 'IN_REVIEW'] } },
      });
      const grants = await tx.organizationSubscription.count();
      return {
        users,
        activeUsers,
        organizations,
        publishedEvents,
        registrations,
        checkIns,
        openReports,
        openSupport,
        grants,
        paymentsEnabled: false,
      };
    });
  }
  subscriptionOverview(auth: AuthContext, id: string, page: number) {
    return this.admin(auth, false, async (tx) => {
      if (!(await tx.organization.findUnique({ where: { id } })))
        throw new NotFoundException('Organization not found');
      return this.billing.overview(tx, id, page);
    });
  }
  eventCover(auth: AuthContext, id: string) {
    return this.admin(auth, false, async (tx) => {
      const media = await tx.eventMedia.findUnique({
        where: { eventId_kind: { eventId: id, kind: 'COVER' } },
      });
      if (!media) throw new NotFoundException('Cover unavailable');
      return Buffer.from(media.data);
    });
  }
  inspectEvent(auth: AuthContext, id: string) {
    return this.admin(auth, false, async (tx) => {
      const event = await tx.event.findUnique({
        where: { id },
        select: {
          ...approvalSelect,
          id: true,
          organizationId: true,
          title: true,
          description: true,
          slug: true,
          createdAt: true,
          status: true,
          visibility: true,
          startsAt: true,
          endsAt: true,
          timezone: true,
          locationType: true,
          venue: true,
          onlineUrl: true,
          publishedAt: true,
          capacity: true,
          moderationBlockedAt: true,
          moderationReason: true,
          organization: {
            select: { id: true, name: true, approvalStatus: true, archivedAt: true, contactEmail: true, website: true },
          },
          category: { select: { name: true } },
          _count: { select: { registrations: true, reports: true } },
          speakers: { select: { name: true, title: true } },
          media: { where: { kind: 'COVER' }, select: { digest: true } },
          sessions: { select: { title: true, description: true, startsAt: true, endsAt: true } },
          registrationForm: {
            select: { fields: { select: { label: true, type: true, required: true } } },
          },
        },
      });
      if (!event) throw new NotFoundException('Event not found');
      const history = await tx.auditLog.findMany({
        where: {
          organizationId: event.organizationId,
          action: {
            in: [
              'EVENT_PUBLISHED',
              'EVENT_UPDATED',
              'EVENT_UNPUBLISH',
              'EVENT_CANCEL',
              'PLATFORM_EVENT_MODERATED',
            ],
          },
          metadata: { path: ['eventId'], equals: id },
        },
        select: { id: true, action: true, actorId: true, createdAt: true },
        orderBy: { createdAt: 'desc' },
        take: 50,
      });
      return { ...event, history };
    });
  }
  list(auth: AuthContext, resource: string, q: PlatformQuery, context: AuditContext) {
    return this.admin(auth, false, async (tx) => {
      const search = q.q ? { contains: q.q, mode: 'insensitive' as const } : undefined;
      let items: unknown[], total: number;
      if (resource === 'users') {
        const where: Prisma.UserWhereInput = search
          ? { OR: [{ name: search }, { email: search }] }
          : {};
        items = await tx.user.findMany({ where, select: userSelect, orderBy, ...paging(q) });
        total = await tx.user.count({ where });
      } else if (resource === 'organizations' || resource === 'subscriptions') {
        const where: Prisma.OrganizationWhereInput = search
          ? { OR: [{ name: search }, { slug: search }] }
          : {};
        const rows = await tx.organization.findMany({
          where: { ...where, approvalStatus: q.approval },
          orderBy,
          ...paging(q),
          select: {
            ...approvalSelect,
            description: true,
            website: true,
            contactEmail: true,
            members: { where: { role: 'OWNER' }, select: { user: { select: userSelect } } },
            id: true,
            name: true,
            slug: true,
            archivedAt: true,
            createdAt: true,
            subscription: true,
            _count: { select: { members: true, events: true } },
          },
        });
        const count = await tx.organization.count({
          where: { ...where, approvalStatus: q.approval },
        });
        items = rows.map((row) => ({ ...row, effectivePlan: effectivePlan(row.subscription) }));
        total = count;
      } else if (resource === 'events') {
        const where: Prisma.EventWhereInput = {
          ...(search ? { OR: [{ title: search }, { slug: search }] } : {}),
          ...(q.organizationId ? { organizationId: q.organizationId } : {}),
          ...(q.category
            ? { category: { name: { equals: q.category, mode: 'insensitive' } } }
            : {}),
          ...(q.from || q.to
            ? {
                startsAt: {
                  ...(q.from ? { gte: new Date(q.from) } : {}),
                  ...(q.to ? { lte: new Date(q.to) } : {}),
                },
              }
            : {}),
          ...(q.publication ? { status: q.publication } : {}),
          ...(q.moderation === 'BLOCKED' ? { moderationBlockedAt: { not: null } } : {}),
          ...(q.moderation === 'UNBLOCKED' ? { moderationBlockedAt: null } : {}),
        };
        items = await tx.event.findMany({
          where,
          orderBy,
          ...paging(q),
          select: {
            ...approvalSelect,
            description: true,
            startsAt: true,
            endsAt: true,
            timezone: true,
            locationType: true,
            venue: true,
            onlineUrl: true,
            capacity: true,
            visibility: true,
            organization: {
              select: {
                name: true,
                approvalStatus: true,
                contactEmail: true,
                website: true,
                archivedAt: true,
              },
            },
            category: { select: { name: true } },
            publishedAt: true,
            _count: { select: { registrations: true, reports: true } },
            speakers: { select: { name: true, title: true } },
            media: { where: { kind: 'COVER' }, select: { digest: true } },
            sessions: { select: { title: true, description: true, startsAt: true, endsAt: true } },
            registrationForm: {
              select: { fields: { select: { label: true, type: true, required: true } } },
            },
            id: true,
            title: true,
            slug: true,
            status: true,
            organizationId: true,
            moderationBlockedAt: true,
            moderationReason: true,
            createdAt: true,
          },
        });
        total = await tx.event.count({ where });
      } else if (resource === 'reports') {
        const where: Prisma.ContentReportWhereInput = {
          state: q.state,
          ...(search ? { reason: search } : {}),
        };
        items = await tx.contentReport.findMany({
          where,
          orderBy,
          ...paging(q),
          include: {
            event: {
              select: {
                title: true,
                slug: true,
                status: true,
                organizationId: true,
                organization: { select: { name: true } },
              },
            },
          },
        });
        total = await tx.contentReport.count({ where });
      } else if (resource === 'support') {
        const where: Prisma.SupportRequestWhereInput = {
          state: q.state,
          ...(search ? { OR: [{ subject: search }, { message: search }] } : {}),
        };
        items = await tx.supportRequest.findMany({ where, orderBy, ...paging(q) });
        total = await tx.supportRequest.count({ where });
      } else if (resource === 'audit') {
        const where: Prisma.AuditLogWhereInput = search ? { action: search } : {};
        // Explicit projection: network hashes, credential payloads and arbitrary legacy metadata stay private.
        items = await tx.auditLog.findMany({
          where,
          orderBy,
          ...paging(q),
          select: {
            id: true,
            actorId: true,
            organizationId: true,
            action: true,
            createdAt: true,
            requestId: true,
          },
        });
        total = await tx.auditLog.count({ where });
        await this.audit.write(
          'PLATFORM_AUDIT_ACCESSED',
          auth.user.id,
          context,
          { page: q.page },
          tx,
        );
      } else throw new NotFoundException('Resource unavailable');
      return { items, total, page: q.page, pageSize: 25 };
    });
  }
  account(auth: AuthContext, id: string, input: AccountStatusDto, context: AuditContext) {
    return this.admin(auth, true, async (tx) => {
      if (id === auth.user.id) throw new ConflictException('Cannot change your own account status');
      await tx.$queryRaw`SELECT "id" FROM "User" WHERE "id" = ${id}::uuid FOR UPDATE`;
      const target = await tx.user.findUnique({ where: { id } });
      if (!target) throw new NotFoundException('Account not found');
      if (target.status === input.status) return { message: 'Account status unchanged' };
      if (input.status === 'DISABLED') {
        if (
          target.platformRole === 'PLATFORM_ADMIN' &&
          (await tx.user.count({
            where: {
              status: 'ACTIVE',
              platformRole: 'PLATFORM_ADMIN',
              emailVerifiedAt: { not: null },
            },
          })) <= 1
        )
          throw new ConflictException('Keep at least one active platform administrator');
        const owned = await tx.organizationMember.findMany({
          where: { userId: id, role: 'OWNER', organization: { archivedAt: null } },
          orderBy: { organizationId: 'asc' },
        });
        for (const member of owned) {
          await tx.$queryRaw`SELECT "id" FROM "Organization" WHERE "id" = ${member.organizationId}::uuid FOR UPDATE`;
          if (
            !(await tx.organizationMember.count({
              where: {
                organizationId: member.organizationId,
                userId: { not: id },
                role: 'OWNER',
                user: { status: 'ACTIVE', emailVerifiedAt: { not: null } },
              },
            }))
          )
            throw new ConflictException(
              'Transfer organization ownership before disabling this account',
            );
        }
      }
      await tx.user.update({
        where: { id },
        data: { status: input.status, credentialVersion: { increment: 1 } },
      });
      await tx.session.deleteMany({ where: { userId: id } });
      await tx.emailVerificationToken.deleteMany({ where: { userId: id } });
      await tx.passwordResetToken.deleteMany({ where: { userId: id } });
      await this.audit.write(
        'PLATFORM_ACCOUNT_STATUS',
        auth.user.id,
        context,
        { userId: id, status: input.status, reason: input.reason },
        tx,
      );
      return { message: 'Account status updated' };
    });
  }
  organization(auth: AuthContext, id: string, input: OrganizationStatusDto, context: AuditContext) {
    return this.admin(auth, true, async (tx) => {
      await tx.$queryRaw`SELECT "id" FROM "Organization" WHERE "id" = ${id}::uuid FOR UPDATE`;
      const org = await tx.organization.findUnique({ where: { id } });
      if (!org) throw new NotFoundException('Organization not found');
      if (Boolean(org.archivedAt) === input.archived)
        return { message: 'Organization status unchanged' };
      if (input.archived)
        await this.approvals.suspendOrganization(tx, auth, id, input.reason, context);
      if (
        !input.archived &&
        !(await tx.organizationMember.count({
          where: {
            organizationId: id,
            role: 'OWNER',
            user: { status: 'ACTIVE', emailVerifiedAt: { not: null } },
          },
        }))
      )
        throw new ConflictException('An active owner is required to restore this organization');
      await tx.organization.update({
        where: { id },
        data: { archivedAt: input.archived ? new Date() : null },
      });
      const owners = await tx.organizationMember.findMany({
        where: { organizationId: id, role: 'OWNER', user: { status: 'ACTIVE' } },
        select: { userId: true, user: { select: { locale: true } } },
      });
      for (const owner of owners) {
        const ar = owner.user.locale === 'ar';
        await tx.notification.create({
          data: {
            userId: owner.userId,
            organizationId: id,
            kind: 'EVENT_UPDATED',
            title: input.archived
              ? ar
                ? 'تم تعليق المؤسسة'
                : 'Organization suspended'
              : ar
                ? 'تمت استعادة المؤسسة'
                : 'Organization restored',
            body: input.reason,
            actionUrl: '/' + (ar ? 'ar' : 'en') + '/organizations/' + id + '/settings',
            dedupeKey: 'organization-moderation:' + id + ':' + Date.now() + ':' + owner.userId,
          },
        });
      }
      await tx.session.updateMany({
        where: { activeOrganizationId: id },
        data: { activeOrganizationId: null },
      });
      await this.audit.write(
        'PLATFORM_ORGANIZATION_STATUS',
        auth.user.id,
        context,
        { archived: input.archived, reason: input.reason },
        tx,
        id,
      );
      return { message: 'Organization status updated' };
    });
  }
  moderate(auth: AuthContext, id: string, input: ModerationDto, context: AuditContext) {
    return this.admin(auth, true, async (tx) => {
      const action = input.action ?? (input.blocked ? 'BLOCK' : 'CLEAR');
      if (!input.action && input.blocked === undefined)
        throw new BadRequestException('Choose a moderation action');
      const initial = await tx.event.findUnique({
        where: { id },
        select: { organizationId: true },
      });
      if (!initial) throw new NotFoundException('Event not found');
      await tx.$queryRaw`SELECT "id" FROM "Organization" WHERE "id" = ${initial.organizationId}::uuid FOR UPDATE`;
      await tx.$queryRaw`SELECT "id" FROM "Event" WHERE "id" = ${id}::uuid FOR UPDATE`;
      const event = await tx.event.findUniqueOrThrow({ where: { id } });
      if (
        (action === 'CLEAR' && !event.moderationBlockedAt) ||
        (action === 'BLOCK' && event.moderationBlockedAt) ||
        (action === 'HIDE' && event.status === 'UNPUBLISHED' && !!event.moderationBlockedAt) ||
        (action === 'SUSPEND' &&
          !!event.moderationBlockedAt &&
          !!(
            await tx.organization.findUniqueOrThrow({
              where: { id: initial.organizationId },
              select: { archivedAt: true },
            })
          ).archivedAt) ||
        (action === 'CANCEL' && event.status === 'CANCELLED')
      )
        return { message: 'Moderation unchanged' };
      if (event.status === 'CANCELLED' && action !== 'CANCEL')
        throw new ConflictException('Cancelled events cannot be restored');
      const blocked = action === 'HIDE' || action === 'BLOCK' || action === 'SUSPEND';
      const now = new Date();
      await tx.event.update({
        where: { id },
        data: {
          moderationBlockedAt: blocked
            ? now
            : action === 'CLEAR'
              ? null
              : event.moderationBlockedAt,
          moderationReason: action === 'CLEAR' ? '' : input.reason,
          ...(action === 'CANCEL'
            ? { status: 'CANCELLED' as const, cancelledAt: now }
            : action === 'HIDE' || blocked
              ? { status: 'UNPUBLISHED' as const }
              : {}),
        },
      });
      if (action === 'SUSPEND') {
        await this.approvals.suspendOrganization(
          tx,
          auth,
          initial.organizationId,
          input.reason,
          context,
        );
        await tx.organization.update({
          where: { id: initial.organizationId },
          data: { archivedAt: now },
        });
      }
      if (action === 'CANCEL') {
        await tx.registration.updateMany({
          where: { eventId: id, status: 'CONFIRMED' },
          data: { status: 'CANCELLED' },
        });
        await tx.ticket.updateMany({
          where: { registration: { eventId: id }, revokedAt: null },
          data: {
            revokedAt: now,
            guestAccessHash: null,
            guestAccessExpiresAt: null,
            guestAccessEncrypted: null,
          },
        });
        await this.emails.enqueueCampaign(tx, id, 'EVENT_CANCELLED', 'platform-moderation');
      }
      if (blocked) {
        const attendees = await tx.registration.findMany({
          where: {
            eventId: id,
            status: 'CONFIRMED',
            userId: { not: null },
            user: { status: 'ACTIVE' },
          },
          select: { userId: true, user: { select: { locale: true } } },
        });
        for (const attendee of attendees) {
          if (!attendee.userId || !attendee.user) continue;
          const ar = attendee.user.locale === 'ar';
          await tx.notification.create({
            data: {
              userId: attendee.userId,
              organizationId: initial.organizationId,
              eventId: id,
              kind: 'EVENT_UPDATED',
              title: ar ? 'الفعالية غير متاحة مؤقتًا' : 'Event temporarily unavailable',
              body: ar
                ? 'تم إيقاف الفعالية مؤقتًا. تسجيلك محفوظ؛ تابع الإشعارات للمستجدات.'
                : 'This event is temporarily unavailable. Your registration is preserved; watch for updates.',
              actionUrl: '/' + (ar ? 'ar' : 'en') + '/registrations',
              dedupeKey: 'moderation-attendee:' + id + ':' + action + ':' + now.getTime() + ':' + attendee.userId,
            },
          });
        }
      }
      const owners = await tx.organizationMember.findMany({
        where: {
          organizationId: initial.organizationId,
          role: 'OWNER',
          user: { status: 'ACTIVE' },
        },
        select: { userId: true, user: { select: { locale: true } } },
      });
      for (const owner of owners) {
        const ar = owner.user.locale === 'ar';
        await tx.notification.create({
          data: {
            userId: owner.userId,
            organizationId: initial.organizationId,
            eventId: id,
            kind: action === 'CANCEL' ? 'EVENT_CANCELLED' : 'EVENT_UPDATED',
            title: ar ? 'إجراء إداري على الفعالية' : 'Event moderation action',
            body: input.reason,
            actionUrl: '/' + (ar ? 'ar' : 'en') + '/dashboard/events',
            dedupeKey: 'moderation:' + id + ':' + action + ':' + now.getTime() + ':' + owner.userId,
          },
        });
      }
      await this.audit.write(
        'PLATFORM_EVENT_MODERATED',
        auth.user.id,
        context,
        { eventId: id, action, reason: input.reason },
        tx,
        initial.organizationId,
      );
      return { message: 'Event moderation updated' };
    });
  }
  subscription(auth: AuthContext, id: string, input: SubscriptionDto, context: AuditContext) {
    return this.admin(auth, true, async (tx) => {
      if (!this.config.get('MONETIZATION_ENABLED', { infer: true }))
        throw new ConflictException('Paid subscriptions are unavailable during the free launch');
      await tx.$queryRaw`SELECT "id" FROM "Organization" WHERE "id" = ${id}::uuid FOR UPDATE`;
      if (!(await tx.organization.findFirst({ where: { id, archivedAt: null } })))
        throw new NotFoundException('Organization not found');
      const current = await tx.organizationSubscription.findUnique({
        where: { organizationId: id },
      });
      if ((current?.revision ?? 0) !== input.revision)
        throw new ConflictException('Subscription changed; reload before retrying');
      const endsAt = input.endsAt ? new Date(input.endsAt) : null;
      if (input.plan === 'FREE' && (input.state !== 'ACTIVE' || endsAt))
        throw new BadRequestException('Free plan must be active without an expiry');
      if (
        input.plan !== 'FREE' &&
        (!endsAt ||
          (['ACTIVE', 'TRIALING', 'CANCELLED'].includes(input.state) && endsAt <= new Date()) ||
          endsAt.getTime() > Date.now() + 366 * 86400000)
      )
        throw new BadRequestException('Manual grants require an expiry within 366 days');
      const revision = (current?.revision ?? 0) + 1;
      const data = { plan: input.plan, state: input.state, endsAt, revision };
      await tx.organizationSubscription.upsert({
        where: { organizationId: id },
        create: { organizationId: id, ...data },
        update: data,
      });
      await tx.subscriptionChange.create({
        data: { organizationId: id, actorId: auth.user.id, reason: input.reason, ...data },
      });
      await this.audit.write(
        'PLATFORM_SUBSCRIPTION_CHANGED',
        auth.user.id,
        context,
        {
          ...data,
          endsAt: endsAt?.toISOString() ?? null,
          reason: input.reason,
          source: 'MANUAL',
          payment: false,
        },
        tx,
        id,
      );
      return { message: 'Manual subscription access updated' };
    });
  }
  review(
    auth: AuthContext,
    resource: 'support' | 'reports',
    id: string,
    input: SupportReviewDto | ReportReviewDto,
    context: AuditContext,
  ) {
    return this.admin(auth, true, async (tx) => {
      if (resource === 'support' && 'response' in input) {
        if (!(await tx.supportRequest.findUnique({ where: { id } })))
          throw new NotFoundException('Request not found');
        await tx.supportRequest.update({ where: { id }, data: input });
      } else if (resource === 'reports' && 'reviewNote' in input) {
        if (!(await tx.contentReport.findUnique({ where: { id } })))
          throw new NotFoundException('Report not found');
        await tx.contentReport.update({ where: { id }, data: input });
      } else throw new BadRequestException('Invalid review');
      await this.audit.write(
        'PLATFORM_' + resource.toUpperCase() + '_REVIEWED',
        auth.user.id,
        context,
        { id, state: input.state },
        tx,
      );
      return { message: 'Review saved' };
    });
  }
}

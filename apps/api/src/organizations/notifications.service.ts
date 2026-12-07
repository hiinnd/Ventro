import { Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client';
import type { AuthContext } from '../auth/auth.service';
import { OrganizationService } from './organization.service';
import type { NotificationPreferencesDto, NotificationQuery } from './notifications.dto';
const defaults = {
  registrationEmail: true,
  eventEmail: true,
  certificateEmail: true,
  invitationEmail: true,
};
const fields = {
  registrationEmail: true,
  eventEmail: true,
  certificateEmail: true,
  invitationEmail: true,
} as const;
const select = {
  id: true,
  organizationId: true,
  eventId: true,
  kind: true,
  title: true,
  body: true,
  actionUrl: true,
  readAt: true,
  emailedAt: true,
  createdAt: true,
} as const;
@Injectable()
export class NotificationsService {
  constructor(private readonly organizations: OrganizationService) {}
  list(auth: AuthContext, query: NotificationQuery) {
    return this.organizations.withVerifiedActor(auth, async (tx) => {
      const now = new Date();
      const where: Prisma.NotificationWhereInput = {
        userId: auth.user.id,
        ...(query.organizationId ? { organizationId: query.organizationId } : {}),
      };
      const cursor = query.cursor
        ? await tx.notification.findFirst({
            where: { ...where, id: query.cursor },
            select: { id: true, createdAt: true },
          })
        : null;
      if (query.cursor && !cursor) throw new NotFoundException('Notification unavailable');
      const rows = await tx.notification.findMany({
        where: {
          ...where,
          ...(query.filter === 'UNREAD' ? { readAt: null } : {}),
          ...(cursor
            ? {
                OR: [
                  { createdAt: { lt: cursor.createdAt } },
                  { createdAt: cursor.createdAt, id: { lt: cursor.id } },
                ],
              }
            : {}),
        },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        take: query.limit + 1,
        select,
      });
      const unreadCount = await tx.notification.count({ where: { ...where, readAt: null } });
      return {
        items: rows.slice(0, query.limit).map((row) => {
          const actionUrl =
            /^\/(en|ar)\/platform$/.test(row.actionUrl) && row.eventId
              ? row.actionUrl + '?eventId=' + row.eventId
              : row.actionUrl;
          return {
            ...row,
            createdAt: row.createdAt.toISOString(),
            readAt: row.readAt?.toISOString() ?? null,
            emailedAt: row.emailedAt?.toISOString() ?? null,
            actionUrl:
              /^\/(en|ar)\/(tickets|registrations|invitations|platform(?:\?eventId=[a-f0-9-]{36})?|dashboard\/events|organizations\/[a-f0-9-]{36}\/settings|certificates\/verify\/[a-f0-9-]{36})$/.test(
                actionUrl,
              )
                ? actionUrl
                : '',
          };
        }),
        nextCursor: rows.length > query.limit ? rows[query.limit - 1]!.id : null,
        unreadCount,
        generatedAt: now.toISOString(),
      };
    });
  }
  read(auth: AuthContext, id: string, read: boolean) {
    return this.organizations.withVerifiedActor(auth, async (tx) => {
      const row = await tx.notification.findFirst({
        where: { id, userId: auth.user.id },
        select: { readAt: true },
      });
      if (!row) throw new NotFoundException('Notification unavailable');
      await tx.notification.updateMany({
        where: { id, userId: auth.user.id, ...(read ? { readAt: null } : {}) },
        data: { readAt: read ? new Date() : null },
      });
      return { message: 'Notification updated' };
    });
  }
  readAll(auth: AuthContext, organizationId?: string) {
    return this.organizations.withVerifiedActor(auth, async (tx) => {
      const now = new Date();
      await tx.notification.updateMany({
        where: {
          userId: auth.user.id,
          readAt: null,
          createdAt: { lte: now },
          ...(organizationId ? { organizationId } : {}),
        },
        data: { readAt: now },
      });
      return { message: 'Notifications updated' };
    });
  }
  preferences(auth: AuthContext, input?: NotificationPreferencesDto) {
    return this.organizations.withVerifiedActor(auth, async (tx) => {
      if (!input)
        return (
          (await tx.notificationPreference.findUnique({
            where: { userId: auth.user.id },
            select: fields,
          })) ?? defaults
        );
      const data = Object.fromEntries(
        Object.keys(defaults).flatMap((key) => {
          const value = input[key as keyof NotificationPreferencesDto];
          return typeof value === 'boolean' ? [[key, value]] : [];
        }),
      );
      return tx.notificationPreference.upsert({
        where: { userId: auth.user.id },
        create: { userId: auth.user.id, ...data },
        update: data,
        select: fields,
      });
    });
  }
  deliveries(auth: AuthContext, query: NotificationQuery) {
    return this.organizations.withVerifiedActor(auth, async (tx) => {
      const where: Prisma.EmailOutboxWhereInput = {
        userId: auth.user.id,
        createdAt: { gte: new Date(Date.now() - 7 * 86400000) },
        ...(query.organizationId
          ? {
              OR: [
                { registration: { event: { organizationId: query.organizationId } } },
                { invitation: { organizationId: query.organizationId } },
              ],
            }
          : {}),
      };
      const cursor = query.cursor
        ? await tx.emailOutbox.findFirst({
            where: { ...where, id: query.cursor },
            select: { id: true, createdAt: true },
          })
        : null;
      if (query.cursor && !cursor) throw new NotFoundException('Delivery unavailable');
      const rows = await tx.emailOutbox.findMany({
        where: {
          ...where,
          ...(cursor
            ? {
                AND: [
                  {
                    OR: [
                      { createdAt: { lt: cursor.createdAt } },
                      { createdAt: cursor.createdAt, id: { lt: cursor.id } },
                    ],
                  },
                ],
              }
            : {}),
        },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        take: query.limit + 1,
        select: {
          id: true,
          kind: true,
          status: true,
          attempts: true,
          createdAt: true,
          sentAt: true,
          providerAcceptedAt: true,
          nextAttemptAt: true,
          expiresAt: true,
          lastFailureCode: true,
        },
      });
      return {
        items: rows.slice(0, query.limit).map((row) => ({
          ...row,
          createdAt: row.createdAt.toISOString(),
          sentAt: row.sentAt?.toISOString() ?? null,
          providerAcceptedAt: row.providerAcceptedAt?.toISOString() ?? null,
          nextAttemptAt: row.nextAttemptAt.toISOString(),
          expiresAt: row.expiresAt.toISOString(),
        })),
        nextCursor: rows.length > query.limit ? rows[query.limit - 1]!.id : null,
        retentionDays: 7 as const,
      };
    });
  }
}

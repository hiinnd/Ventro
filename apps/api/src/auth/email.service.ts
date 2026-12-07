import { Injectable, type OnModuleDestroy, type OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PinoLogger } from 'nestjs-pino';
import { createTransport, type Transporter } from 'nodemailer';
import type SMTPTransport from 'nodemailer/lib/smtp-transport';
import { Queue, Worker } from 'bullmq';
import { toBuffer } from 'qrcode';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import sharp from 'sharp';
import { z } from 'zod';
import { PrismaService } from '../database/prisma.service';
import { Prisma, type EmailKind, type EmailOutbox } from '../generated/prisma/client';
import { validCertificate } from '../certificates/eligibility';
import type { Environment } from '../config/environment';
import { RedisService } from '../redis/redis.service';
import { decryptPayload, encryptPayload, randomToken, tokenHash } from './crypto';
import { emailPayloadSchema, renderTransactionalEmail, type EmailPayload } from './email.templates';

const MAX_ATTEMPTS = 8;
const LEASE_MS = 60000;
const retryDelay = (attempt: number) => Math.min(300000, 2000 * 2 ** (attempt - 1));
const guestSecretSchema = z.object({
  ticketId: z.uuid(),
  token: z.string().regex(/^[a-f0-9]{64}$/),
});
export function emailFailureCode(error: unknown) {
  const failure = error as { code?: unknown; responseCode?: unknown } | null;
  if (
    typeof failure?.responseCode === 'number' &&
    failure.responseCode >= 400 &&
    failure.responseCode < 600
  )
    return 'SMTP_' + failure.responseCode;
  return typeof failure?.code === 'string' &&
    [
      'ECONNREFUSED',
      'ETIMEDOUT',
      'EAUTH',
      'ECONNECTION',
      'EPROTOCOL',
      'ESOCKET',
      'ERESPONSE',
      'EENVELOPE',
      'EMESSAGE',
    ].includes(failure.code)
    ? failure.code
    : 'DELIVERY_ERROR';
}
export function smtpAcceptance(info: SMTPTransport.SentMessageInfo, recipient: string) {
  const address = (value: string | { address: string }) =>
    (typeof value === 'string' ? value : value.address).toLowerCase();
  if (
    !info.accepted?.some((value) => address(value) === recipient.toLowerCase()) ||
    info.rejected?.some((value) => address(value) === recipient.toLowerCase()) ||
    !/^2\d\d(?:\s|$)/.test(info.response ?? '')
  )
    throw new Error('SMTP recipient acceptance was not established');
  return {
    providerMessageId: String(info.messageId).slice(0, 320),
    providerResponseCode: info.response.slice(0, 3),
  };
}

@Injectable()
export class EmailService implements OnModuleInit, OnModuleDestroy {
  private readonly transport: Transporter<SMTPTransport.SentMessageInfo>;
  private timer?: ReturnType<typeof setInterval>;
  private pending?: Promise<void>;
  private queue?: Queue<{ deliveryId: string }>;
  private worker?: Worker<{ deliveryId: string }>;
  private ticks = 0;
  private stopping = false;
  private logo?: Promise<Buffer>;
  constructor(
    private readonly db: PrismaService,
    private readonly config: ConfigService<Environment, true>,
    private readonly logger: PinoLogger,
    private readonly redis: RedisService,
  ) {
    this.transport = createTransport({
      host: config.get('SMTP_HOST', { infer: true }),
      port: config.get('SMTP_PORT', { infer: true }),
      secure: config.get('SMTP_SECURE', { infer: true }),
      requireTLS: config.get('SMTP_REQUIRE_TLS', { infer: true }),
      auth: config.get('SMTP_USER', { infer: true })
        ? {
            user: config.get('SMTP_USER', { infer: true }),
            pass: config.get('SMTP_PASSWORD', { infer: true }),
          }
        : undefined,
      connectionTimeout: 5000,
      greetingTimeout: 5000,
      socketTimeout: 10000,
      disableFileAccess: true,
      disableUrlAccess: true,
    });
  }
  private secret() {
    return this.config.get('AUTH_SECRET', { infer: true });
  }
  private appUrl(locale: string, path: string) {
    return this.config.get('AUTH_APP_URL', { infer: true }) + '/' + locale + path;
  }
  enqueue(
    tx: Prisma.TransactionClient,
    user: { id: string; email: string; locale: string; name?: string },
    kind: EmailKind,
    expiresAt: Date,
    link?: string,
    hash?: string,
  ) {
    return tx.emailOutbox.create({
      data: {
        userId: user.id,
        kind,
        expiresAt,
        tokenHash: hash,
        ...(hash ? { dedupeKey: kind + ':' + hash } : {}),
        encryptedPayload: encryptPayload(this.secret(), {
          to: user.email,
          participantName: user.name,
          locale: user.locale === 'ar' ? 'ar' : 'en',
          link,
        }),
      },
    });
  }
  async enqueueApproval(
    tx: Prisma.TransactionClient,
    user: { id: string; email: string; name: string; locale: string },
    approval: NonNullable<EmailPayload['approval']>,
  ) {
    const locale = user.locale === 'ar' ? 'ar' : 'en';
    const kind = approval.recipientRole === 'ADMIN' ? 'APPROVAL_REQUESTED' : 'APPROVAL_DECIDED';
    const dedupeKey = [
      'approval',
      approval.target,
      approval.targetId,
      approval.version,
      approval.status,
      user.id,
    ].join(':');
    const path =
      approval.recipientRole === 'ADMIN'
        ? '/platform'
        : approval.target === 'ORGANIZATION'
          ? '/organizations/' + approval.organizationId + '/settings'
          : '/dashboard/events';
    const actionUrl = '/' + locale + path;
    const titles = {
      en: {
        NOT_SUBMITTED: 'Organization changes require review',
        PENDING: 'Review requested',
        APPROVED: 'Review approved',
        REJECTED: 'Organization verification rejected',
        INFORMATION_REQUIRED: 'Additional organization information required',
        SUSPENDED: 'Organization suspended',
      },
      ar: {
        NOT_SUBMITTED: 'تعديلات المؤسسة تتطلب المراجعة',
        PENDING: 'طلب مراجعة جديد',
        APPROVED: 'تمت الموافقة',
        REJECTED: 'تم رفض توثيق المؤسسة',
        INFORMATION_REQUIRED: 'مطلوب معلومات إضافية عن المؤسسة',
        SUSPENDED: 'تم تعليق المؤسسة',
      },
    };
    await tx.notification.upsert({
      where: { dedupeKey },
      update: {},
      create: {
        userId: user.id,
        organizationId: approval.organizationId,
        ...(approval.target === 'EVENT' ? { eventId: approval.targetId } : {}),
        kind,
        title: titles[locale][approval.status],
        body: approval.title + (approval.reason ? '\n' + approval.reason : ''),
        actionUrl,
        dedupeKey,
      },
    });
    return tx.emailOutbox.upsert({
      where: { dedupeKey },
      update: {},
      create: {
        userId: user.id,
        kind,
        dedupeKey,
        expiresAt: new Date(Date.now() + 7 * 86400000),
        encryptedPayload: encryptPayload(this.secret(), {
          to: user.email,
          locale,
          participantName: user.name,
          approval,
          link: this.appUrl(locale, path),
        }),
      },
    });
  }

  private async validApproval(claimed: EmailOutbox, payload: EmailPayload) {
    const notice = payload.approval;
    if (!notice || !claimed.userId || notice.target === 'EVENT') return false;
    const user = await this.db.user.findFirst({
      where: { id: claimed.userId, status: 'ACTIVE', emailVerifiedAt: { not: null } },
      select: { platformRole: true },
    });
    if (!user) return false;
    if (notice.recipientRole === 'ADMIN') {
      if (user.platformRole !== 'PLATFORM_ADMIN' || claimed.kind !== 'APPROVAL_REQUESTED')
        return false;
    } else if (
      claimed.kind !== 'APPROVAL_DECIDED' ||
      !(await this.db.organizationMember.findFirst({
        where: {
          userId: claimed.userId,
          organizationId: notice.organizationId,
          role: 'OWNER',
        },
      }))
    )
      return false;
    const row =
      notice.target === 'ORGANIZATION'
        ? await this.db.organization.findFirst({
            where: {
              id: notice.targetId,
              ...(notice.status === 'SUSPENDED' ? {} : { archivedAt: null }),
            },
          })
        : await this.db.event.findFirst({
            where: {
              id: notice.targetId,
              organizationId: notice.organizationId,
              status: { not: 'CANCELLED' },
              organization: { archivedAt: null },
            },
          });
    return Boolean(
      row && row.approvalVersion === notice.version && row.approvalStatus === notice.status,
    );
  }

  async enqueueInvitation(
    tx: Prisma.TransactionClient,
    invitation: { id: string; email: string; tokenHash: string; expiresAt: Date },
    organization: { name: string; locale: string },
    link: string,
  ) {
    const recipient = await tx.user.findFirst({
      where: { email: invitation.email, status: 'ACTIVE', emailVerifiedAt: { not: null } },
      include: { notificationPreferences: true },
    });
    if (recipient) {
      const locale = recipient.locale === 'ar' ? 'ar' : 'en';
      await tx.notification.upsert({
        where: { dedupeKey: 'invitation:' + invitation.tokenHash },
        update: {},
        create: {
          userId: recipient.id,
          organizationId: (
            await tx.organizationInvitation.findUniqueOrThrow({
              where: { id: invitation.id },
              select: { organizationId: true },
            })
          ).organizationId,
          kind: 'ORGANIZATION_INVITATION',
          title: locale === 'ar' ? 'دعوة للانضمام إلى فريق' : 'Team invitation',
          body: organization.name,
          actionUrl: '/' + locale + '/invitations',
          dedupeKey: 'invitation:' + invitation.tokenHash,
        },
      });
      if (recipient.notificationPreferences?.invitationEmail === false) return null;
    }
    return tx.emailOutbox.upsert({
      where: { dedupeKey: 'invitation:' + invitation.tokenHash },
      update: {},
      create: {
        userId: recipient?.id,
        invitationId: invitation.id,
        kind: 'ORGANIZATION_INVITE',
        tokenHash: invitation.tokenHash,
        dedupeKey: 'invitation:' + invitation.tokenHash,
        expiresAt: invitation.expiresAt,
        encryptedPayload: encryptPayload(this.secret(), {
          to: invitation.email,
          locale: organization.locale === 'ar' ? 'ar' : 'en',
          link,
          organizationName: organization.name,
        }),
      },
    });
  }
  async enqueueRegistrationConfirmation(tx: Prisma.TransactionClient, registrationId: string) {
    const confirmation = await this.enqueueParticipant(
      tx,
      registrationId,
      'EVENT_NOTIFICATION',
      'registration-confirmed:' + registrationId,
    );
    // A reminder campaign may already be complete when someone registers late.
    // Share its per-registration key with fan-out, including concurrent discovery.
    const registration = await tx.registration.findUniqueOrThrow({
      where: { id: registrationId },
      select: { eventId: true, event: { select: { startsAt: true, status: true } } },
    });
    if (
      registration.event.status === 'PUBLISHED' &&
      registration.event.startsAt &&
      registration.event.startsAt > new Date()
    ) {
      const campaign = await tx.emailCampaign.findFirst({
        where: {
          eventId: registration.eventId,
          kind: 'EVENT_REMINDER',
          scheduledStart: registration.event.startsAt,
        },
        select: { id: true },
      });
      if (campaign)
        await this.enqueueParticipant(
          tx,
          registrationId,
          'EVENT_REMINDER',
          'campaign:' + campaign.id + ':' + registrationId,
          undefined,
          registration.event.startsAt,
        );
    }
    return confirmation;
  }
  enqueueCertificate(tx: Prisma.TransactionClient, registrationId: string, certificateId: string) {
    return this.enqueueParticipant(
      tx,
      registrationId,
      'CERTIFICATE_NOTIFICATION',
      'certificate:' + certificateId,
      certificateId,
    );
  }
  async enqueueCampaign(
    tx: Prisma.TransactionClient,
    eventId: string,
    kind: 'EVENT_UPDATED' | 'EVENT_CANCELLED',
    revision: string,
  ) {
    const dedupeKey = kind + ':' + eventId + ':' + revision;
    // NOW() is the transaction start, which can precede a tenant-lock wait.
    // Capture the audience after the mutation so earlier committed attendees are included.
    const [clock] = await tx.$queryRaw<Array<{ now: Date }>>`SELECT clock_timestamp() AS "now"`;
    return tx.emailCampaign.upsert({
      where: { dedupeKey },
      create: { dedupeKey, eventId, kind, createdAt: clock!.now },
      update: {},
    });
  }
  private async participantPayload(
    tx: Prisma.TransactionClient,
    registrationId: string,
    kind: EmailKind,
    certificateId?: string | null,
  ) {
    const registration = await tx.registration.findUnique({
      where: { id: registrationId },
      include: {
        ticket: true,
        user: { include: { notificationPreferences: true } },
        event: { include: { organization: true } },
      },
    });
    if (
      !registration ||
      (registration.event.organization.archivedAt && kind !== 'EVENT_CANCELLED') ||
      (registration.user && registration.user.status !== 'ACTIVE')
    )
      return null;
    const { event, ticket, user } = registration;
    const cancellation = kind === 'EVENT_CANCELLED';
    const certificateNotice = kind === 'CERTIFICATE_NOTIFICATION';
    if (
      cancellation
        ? event.status !== 'CANCELLED'
        : registration.status !== 'CONFIRMED' ||
          event.status === 'CANCELLED' ||
          (!certificateNotice &&
            (event.status !== 'PUBLISHED' ||
              event.organization.approvalStatus !== 'APPROVED' ||
              event.moderationBlockedAt ||
              !ticket ||
              ticket.revokedAt))
    )
      return null;
    const preference = user?.notificationPreferences;
    const emailEnabled = !(
      user &&
      (kind === 'EVENT_NOTIFICATION'
        ? preference?.registrationEmail === false
        : certificateNotice
          ? preference?.certificateEmail === false
          : preference?.eventEmail === false)
    );
    if (kind === 'EVENT_REMINDER' && (!event.startsAt || event.startsAt <= new Date())) return null;
    const locale = (user?.locale ?? registration.locale) === 'ar' ? 'ar' : 'en';
    // Reissue only expired guest capabilities. Keep every still-valid original link intact.
    // Compare-and-swap prevents simultaneous reminder/update workers from rotating twice.
    if (
      !user &&
      !cancellation &&
      !certificateNotice &&
      ticket &&
      ticket.guestAccessExpiresAt &&
      ticket.guestAccessExpiresAt <= new Date()
    ) {
      const token = randomToken();
      await tx.ticket.updateMany({
        where: {
          id: ticket.id,
          guestAccessHash: ticket.guestAccessHash,
          guestAccessExpiresAt: { lte: new Date() },
          revokedAt: null,
          registration: { userId: null },
        },
        data: {
          guestAccessHash: tokenHash(token),
          guestAccessExpiresAt: new Date(Date.now() + 30 * 86400000),
          guestAccessEncrypted: encryptPayload(this.secret(), { ticketId: ticket.id, token }),
        },
      });
      const refreshed = await tx.ticket.findUniqueOrThrow({ where: { id: ticket.id } });
      Object.assign(ticket, refreshed);
    }
    let link: string | undefined;
    if (certificateNotice) {
      if (!certificateId) return null;
      const [certificate] = await tx.$queryRaw<Array<{ verificationId: string }>>(
        Prisma.sql`SELECT c."verificationId" FROM "Certificate" c WHERE c."id"=${certificateId}::uuid AND c."registrationId"=${registrationId}::uuid AND ${validCertificate()}`,
      );
      if (!certificate) return null;
      link = this.appUrl(locale, '/certificates/verify/' + certificate.verificationId);
    } else if (user) {
      link = this.appUrl(locale, cancellation ? '/registrations' : '/tickets');
    } else if (
      !cancellation &&
      ticket?.guestAccessEncrypted &&
      ticket.guestAccessExpiresAt &&
      ticket.guestAccessExpiresAt > new Date()
    ) {
      const saved = guestSecretSchema.parse(
        decryptPayload(this.secret(), ticket.guestAccessEncrypted),
      );
      if (saved.ticketId !== ticket.id || tokenHash(saved.token) !== ticket.guestAccessHash)
        throw new Error('Invalid encrypted ticket access');
      link = this.appUrl(locale, '/guest-tickets/' + ticket.id + '?token=' + saved.token);
    }
    const contact = z.email().safeParse(event.organization.contactEmail);
    const payload: EmailPayload = {
      to: registration.attendeeEmail,
      participantName: registration.attendeeName,
      locale,
      link,
      event: {
        title: event.title,
        startsAt: event.startsAt?.toISOString() ?? null,
        timezone: event.timezone,
        locationType: event.locationType,
        venue: event.venue,
        onlineUrl: event.onlineUrl,
        organizerName: event.organization.name,
        ...(contact.success ? { supportEmail: contact.data } : {}),
        ticketId: ticket?.id,
        ...(!cancellation && !certificateNotice && ticket && !ticket.revokedAt
          ? { credential: ticket.credential, ticketUrl: link }
          : {}),
      },
    };
    return { payload, userId: user?.id, event, registration, emailEnabled };
  }
  private async enqueueParticipant(
    tx: Prisma.TransactionClient,
    registrationId: string,
    kind: EmailKind,
    dedupeKey: string,
    certificateId?: string,
    expiresAt = new Date(Date.now() + 7 * 86400000),
  ) {
    const content = await this.participantPayload(tx, registrationId, kind, certificateId);
    if (!content) return null;
    if (content.userId && kind !== 'EVENT_NOTIFICATION') {
      const notificationKind =
        kind === 'CERTIFICATE_NOTIFICATION'
          ? 'CERTIFICATE_ISSUED'
          : kind === 'EVENT_REMINDER'
            ? 'EVENT_REMINDER'
            : kind === 'EVENT_CANCELLED'
              ? 'EVENT_CANCELLED'
              : 'EVENT_UPDATED';
      const rendered = renderTransactionalEmail(
        kind,
        content.payload,
        this.config.get('SMTP_FROM', { infer: true }),
        { qr: false, cover: false },
      );
      await tx.notification.upsert({
        where: { dedupeKey },
        update: {},
        create: {
          dedupeKey,
          userId: content.userId,
          organizationId: content.event.organizationId,
          eventId: content.event.id,
          kind: notificationKind,
          title: [...rendered.subject].slice(0, 180).join(''),
          body: content.event.title,
          actionUrl: content.payload.link ? new URL(content.payload.link).pathname : '',
        },
      });
    }
    if (!content.emailEnabled) return null;
    return tx.emailOutbox.upsert({
      where: { dedupeKey },
      update: {},
      create: {
        dedupeKey,
        registrationId,
        certificateId,
        userId: content.userId,
        kind,
        expiresAt,
        encryptedPayload: encryptPayload(this.secret(), content.payload),
      },
    });
  }
  onModuleInit() {
    const name = 'transactional-email-' + this.config.get('AUTH_RATE_NAMESPACE', { infer: true });
    this.queue = new Queue(name, { connection: this.redis.bullConnection() });
    this.worker = new Worker(name, (job) => this.work(job.data.deliveryId), {
      connection: this.redis.bullConnection(),
      concurrency: 4,
    });
    this.queue.on('error', () => this.logger.warn('Email queue unavailable'));
    this.worker.on('error', () => this.logger.warn('Email worker unavailable'));
    this.timer = setInterval(() => {
      if (!this.pending && !this.stopping)
        this.pending = this.dispatch()
          .catch(() => this.logger.warn('Email outbox temporarily unavailable'))
          .finally(() => {
            this.pending = undefined;
          });
    }, 2000);
    this.timer.unref();
  }
  async onModuleDestroy() {
    this.stopping = true;
    clearInterval(this.timer);
    await this.pending;
    await Promise.all([this.worker?.close(), this.queue?.close()]);
    this.transport.close();
  }
  private async reminders() {
    const now = new Date();
    const until = new Date(
      now.getTime() + this.config.get('EMAIL_REMINDER_HOURS', { infer: true }) * 3600000,
    );
    // Exclude existing intents before LIMIT so earlier events cannot starve later events.
    const events = await this.db.$queryRaw<Array<{ id: string; startsAt: Date }>>`
      SELECT e."id", e."startsAt" FROM "Event" e JOIN "Organization" o ON o."id" = e."organizationId"
      WHERE e."status" = 'PUBLISHED' AND o."approvalStatus"='APPROVED' AND e."moderationBlockedAt" IS NULL AND o."archivedAt" IS NULL AND e."startsAt" > ${now} AND e."startsAt" <= ${until}
      AND NOT EXISTS (SELECT 1 FROM "EmailCampaign" c WHERE c."eventId" = e."id" AND c."kind" = 'EVENT_REMINDER' AND c."scheduledStart" = e."startsAt")
      ORDER BY e."startsAt", e."id" LIMIT 50`;
    for (const event of events) {
      const dedupeKey = 'reminder:' + event.id + ':' + event.startsAt!.toISOString();
      await this.db.$transaction(async (tx) => {
        // Registration holds the event lock. Capture the audience clock only
        // after that lock, so a waiting discovery cannot miss its committed row.
        const current = await tx.$queryRaw<Array<{ id: string }>>`
          SELECT e."id" FROM "Event" e JOIN "Organization" o ON o."id"=e."organizationId"
          WHERE e."id"=${event.id}::uuid AND e."status"='PUBLISHED' AND o."approvalStatus"='APPROVED' AND e."moderationBlockedAt" IS NULL AND o."archivedAt" IS NULL
            AND e."startsAt"=${event.startsAt} AND e."startsAt">clock_timestamp() FOR SHARE OF e`;
        if (!current.length) return;
        const [clock] = await tx.$queryRaw<Array<{ now: Date }>>`SELECT clock_timestamp() AS "now"`;
        await tx.emailCampaign.upsert({
          where: { dedupeKey },
          update: {},
          create: {
            dedupeKey,
            eventId: event.id,
            kind: 'EVENT_REMINDER',
            scheduledStart: event.startsAt,
            createdAt: clock!.now,
          },
        });
      });
    }
  }
  private async fanOut() {
    await this.db.$transaction(async (tx) => {
      const rows = await tx.$queryRaw<
        Array<{ id: string }>
      >`SELECT "id" FROM "EmailCampaign" WHERE "completedAt" IS NULL ORDER BY "createdAt", "id" LIMIT 1 FOR UPDATE SKIP LOCKED`;
      if (!rows[0]) return;
      const campaign = await tx.emailCampaign.findUniqueOrThrow({
        where: { id: rows[0].id },
        include: { event: true },
      });
      if (
        campaign.kind === 'EVENT_REMINDER' &&
        (!campaign.event.startsAt ||
          campaign.event.startsAt <= new Date() ||
          campaign.event.startsAt.getTime() !== campaign.scheduledStart?.getTime())
      ) {
        await tx.emailCampaign.update({
          where: { id: campaign.id },
          data: { completedAt: new Date() },
        });
        return;
      }
      const recipients = await tx.registration.findMany({
        where: {
          eventId: campaign.eventId,
          createdAt: { lte: campaign.createdAt },
          ...(campaign.cursorRegistrationId ? { id: { gt: campaign.cursorRegistrationId } } : {}),
          ...(campaign.kind === 'EVENT_CANCELLED' ? {} : { status: 'CONFIRMED' }),
        },
        orderBy: { id: 'asc' },
        take: 10,
        select: { id: true },
      });
      for (const recipient of recipients)
        await this.enqueueParticipant(
          tx,
          recipient.id,
          campaign.kind,
          'campaign:' + campaign.id + ':' + recipient.id,
          undefined,
          campaign.kind === 'EVENT_REMINDER'
            ? campaign.scheduledStart!
            : new Date(campaign.createdAt.getTime() + 7 * 86400000),
        );
      await tx.emailCampaign.update({
        where: { id: campaign.id },
        data: {
          cursorRegistrationId: recipients.at(-1)?.id ?? campaign.cursorRegistrationId,
          ...(recipients.length < 10 ? { completedAt: new Date() } : {}),
        },
      });
    });
  }
  private async dispatch() {
    const tick = this.ticks++;
    if (tick % 1800 === 0) await this.cleanup();
    if (tick % 30 === 0) await this.reminders();
    await this.fanOut();
    await this.db.emailOutbox.updateMany({
      where: {
        status: 'PROCESSING',
        leaseUntil: { lt: new Date() },
        attempts: { gte: MAX_ATTEMPTS },
      },
      data: {
        status: 'FAILED',
        leaseUntil: null,
        leaseToken: null,
        lastFailureCode: 'LEASE_EXHAUSTED',
        encryptedPayload: '',
      },
    });
    const due = await this.db.emailOutbox.findMany({
      where: {
        expiresAt: { gt: new Date() },
        attempts: { lt: MAX_ATTEMPTS },
        OR: [
          { status: 'PENDING', nextAttemptAt: { lte: new Date() } },
          { status: 'PROCESSING', leaseUntil: { lt: new Date() } },
        ],
      },
      select: { id: true },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      take: 50,
    });
    await Promise.all(
      due.map((delivery) =>
        this.queue!.add(
          'deliver',
          { deliveryId: delivery.id },
          {
            jobId: 'email-' + delivery.id,
            attempts: MAX_ATTEMPTS,
            backoff: { type: 'exponential', delay: 2000 },
            removeOnComplete: true,
            removeOnFail: true,
          },
        ),
      ),
    );
  }
  private async cancel(claimed: EmailOutbox) {
    await this.db.emailOutbox.updateMany({
      where: { id: claimed.id, status: 'PROCESSING', leaseToken: claimed.leaseToken },
      data: { status: 'CANCELLED', encryptedPayload: '', leaseUntil: null, leaseToken: null },
    });
  }
  private async validToken(claimed: EmailOutbox) {
    if (!claimed.tokenHash) return true;
    const token =
      claimed.kind === 'ORGANIZATION_INVITE'
        ? await this.db.organizationInvitation.findFirst({
            where: {
              tokenHash: claimed.tokenHash,
              status: 'PENDING',
              organization: { archivedAt: null },
            },
          })
        : claimed.kind === 'VERIFY_EMAIL'
          ? await this.db.emailVerificationToken.findUnique({
              where: { tokenHash: claimed.tokenHash },
            })
          : await this.db.passwordResetToken.findUnique({
              where: { tokenHash: claimed.tokenHash },
            });
    return Boolean(token && !('usedAt' in token && token.usedAt) && token.expiresAt > new Date());
  }
  private async work(deliveryId: string) {
    const claimed = await this.db.$transaction(async (tx) => {
      const rows = await tx.$queryRaw<
        Array<{ id: string }>
      >`SELECT "id" FROM "EmailOutbox" WHERE "id" = ${deliveryId}::uuid AND "expiresAt" > NOW() AND "attempts" < ${MAX_ATTEMPTS} AND (("status" = 'PENDING' AND "nextAttemptAt" <= NOW()) OR ("status" = 'PROCESSING' AND "leaseUntil" < NOW())) FOR UPDATE SKIP LOCKED`;
      if (!rows[0]) return null;
      return tx.emailOutbox.update({
        where: { id: rows[0].id },
        data: {
          status: 'PROCESSING',
          attempts: { increment: 1 },
          leaseToken: randomUUID(),
          leaseUntil: new Date(Date.now() + LEASE_MS),
        },
      });
    });
    if (!claimed) return;
    let heartbeat: Promise<unknown> | undefined;
    const timer = setInterval(() => {
      if (!heartbeat)
        heartbeat = this.db.emailOutbox
          .updateMany({
            where: {
              id: claimed.id,
              status: 'PROCESSING',
              leaseToken: claimed.leaseToken,
              leaseUntil: { gt: new Date() },
            },
            data: { leaseUntil: new Date(Date.now() + LEASE_MS) },
          })
          .catch(() => this.logger.warn({ deliveryId: claimed.id }, 'Email lease renewal failed'))
          .finally(() => {
            heartbeat = undefined;
          });
    }, 15000);
    timer.unref();
    try {
      let payload = emailPayloadSchema.parse(
        decryptPayload(this.secret(), claimed.encryptedPayload),
      );
      if (!(await this.validToken(claimed))) {
        await this.cancel(claimed);
        return;
      }
      if (
        (claimed.kind === 'APPROVAL_REQUESTED' || claimed.kind === 'APPROVAL_DECIDED') &&
        !(await this.validApproval(claimed, payload))
      ) {
        await this.cancel(claimed);
        return;
      }
      if (claimed.userId) {
        const user = await this.db.user.findUnique({
          where: { id: claimed.userId },
          select: { status: true, email: true },
        });
        if (!user || user.status !== 'ACTIVE' || user.email !== payload.to) {
          await this.cancel(claimed);
          return;
        }
      }
      if (claimed.kind === 'ORGANIZATION_INVITE') {
        const preference = await this.db.user.findFirst({
          where: { email: payload.to, status: 'ACTIVE', emailVerifiedAt: { not: null } },
          select: { notificationPreferences: { select: { invitationEmail: true } } },
        });
        if (preference?.notificationPreferences?.invitationEmail === false) {
          await this.cancel(claimed);
          return;
        }
      }
      if (claimed.registrationId) {
        const content = await this.participantPayload(
          this.db,
          claimed.registrationId,
          claimed.kind,
          claimed.certificateId,
        );
        if (!content || !content.emailEnabled) {
          await this.cancel(claimed);
          return;
        }
        if (
          claimed.kind === 'EVENT_REMINDER' &&
          content.payload.event?.startsAt !== payload.event?.startsAt
        ) {
          await this.cancel(claimed);
          return;
        }
        payload = content.payload;
      }
      const attachments: Array<{
        filename: string;
        content: Buffer;
        cid: string;
        contentType: string;
      }> = [];
      this.logo ??= readFile(join(__dirname, '../assets/ventro-logo.svg')).then((svg) =>
        sharp(svg).resize({ width: 630 }).png().toBuffer(),
      );
      attachments.push({
        filename: 'ventro-logo.png',
        content: await this.logo,
        cid: 'ventro-logo',
        contentType: 'image/png',
      });
      const qr = Boolean(
        payload.event?.credential &&
        !['EVENT_CANCELLED', 'CERTIFICATE_NOTIFICATION'].includes(claimed.kind),
      );
      if (qr)
        attachments.push({
          filename: 'ventro-ticket-qr.png',
          cid: 'ventro-ticket-qr',
          contentType: 'image/png',
          content: await toBuffer('ventro:ticket:' + payload.event!.credential, {
            width: 440,
            margin: 4,
            errorCorrectionLevel: 'M',
          }),
        });
      if (claimed.registrationId && payload.event) {
        const cover = await this.db.eventMedia.findFirst({
          where: {
            kind: 'COVER',
            event: { registrations: { some: { id: claimed.registrationId } } },
          },
          select: { data: true },
        });
        if (cover) {
          try {
            attachments.push({
              filename: 'ventro-event-cover.jpg',
              cid: 'ventro-event-cover',
              contentType: 'image/jpeg',
              content: await sharp(cover.data, { limitInputPixels: 16000000 })
                .resize(1200, 675, { fit: 'cover', withoutEnlargement: true })
                .jpeg({ quality: 80 })
                .toBuffer(),
            });
          } catch {
            this.logger.warn(
              { deliveryId: claimed.id },
              'Optional email cover could not be rendered',
            );
          }
        }
      }
      const rendered = renderTransactionalEmail(
        claimed.kind,
        payload,
        this.config.get('SUPPORT_EMAIL', { infer: true }) ||
          this.config.get('SMTP_FROM', { infer: true }),
        { qr, cover: attachments.some((attachment) => attachment.cid === 'ventro-event-cover') },
      );
      const sender = this.config.get('SMTP_FROM', { infer: true });
      const info = await this.transport.sendMail({
        from: { name: 'VENTRO', address: sender },
        replyTo:
          payload.event?.supportEmail ||
          this.config.get('SUPPORT_EMAIL', { infer: true }) ||
          sender,
        to: payload.to,
        ...rendered,
        attachments,
        messageId: '<' + claimed.id + '@' + sender.split('@')[1] + '>',
        headers: { 'X-Auto-Response-Suppress': 'All' },
      });
      const acceptance = smtpAcceptance(info, payload.to);
      const now = new Date();
      await this.db.$transaction(async (tx) => {
        const updated = await tx.emailOutbox.updateMany({
          where: { id: claimed.id, status: 'PROCESSING', leaseToken: claimed.leaseToken },
          data: {
            ...acceptance,
            status: 'SENT',
            sentAt: now,
            providerAcceptedAt: now,
            lastFailureCode: null,
            leaseUntil: null,
            leaseToken: null,
            encryptedPayload: '',
          },
        });
        if (updated.count && claimed.dedupeKey && claimed.userId)
          await tx.notification.updateMany({
            where: { userId: claimed.userId, dedupeKey: claimed.dedupeKey, emailedAt: null },
            data: { emailedAt: now },
          });
      });
      // SENT records SMTP acceptance only. SMTP does not prove inbox delivery.
    } catch (error) {
      const failureCode = emailFailureCode(error);
      this.logger.warn(
        { deliveryId: claimed.id, failureCode },
        'Email delivery failed; retry policy applied',
      );
      await this.db.emailOutbox.updateMany({
        where: { id: claimed.id, status: 'PROCESSING', leaseToken: claimed.leaseToken },
        data: {
          status: claimed.attempts >= MAX_ATTEMPTS ? 'FAILED' : 'PENDING',
          leaseUntil: null,
          leaseToken: null,
          lastFailureCode: failureCode,
          nextAttemptAt: new Date(Date.now() + retryDelay(claimed.attempts)),
          ...(claimed.attempts >= MAX_ATTEMPTS ? { encryptedPayload: '' } : {}),
        },
      });
      throw new Error('Email delivery failed');
    } finally {
      clearInterval(timer);
      await heartbeat;
    }
  }
  private async cleanup() {
    const now = new Date();
    const yesterday = new Date(Date.now() - 86400000);
    await this.db.$transaction([
      this.db.session.deleteMany({ where: { expiresAt: { lt: yesterday } } }),
      this.db.emailVerificationToken.deleteMany({
        where: { OR: [{ expiresAt: { lt: yesterday } }, { usedAt: { lt: yesterday } }] },
      }),
      this.db.passwordResetToken.deleteMany({
        where: { OR: [{ expiresAt: { lt: yesterday } }, { usedAt: { lt: yesterday } }] },
      }),
      this.db.ticket.updateMany({
        where: { guestAccessExpiresAt: { lte: now }, guestAccessEncrypted: { not: null } },
        data: { guestAccessEncrypted: null },
      }),
      this.db.emailOutbox.updateMany({
        where: { expiresAt: { lte: now }, status: { in: ['PENDING', 'PROCESSING', 'FAILED'] } },
        data: { status: 'CANCELLED', encryptedPayload: '', leaseUntil: null, leaseToken: null },
      }),
      this.db.emailOutbox.deleteMany({
        where: {
          createdAt: { lt: new Date(Date.now() - 7 * 86400000) },
          status: { in: ['SENT', 'CANCELLED', 'FAILED'] },
        },
      }),
      this.db.emailCampaign.deleteMany({
        where: { completedAt: { lt: new Date(Date.now() - 7 * 86400000) } },
      }),
      this.db.auditLog.deleteMany({
        where: { createdAt: { lt: new Date(Date.now() - 90 * 86400000) } },
      }),
    ]);
  }
}

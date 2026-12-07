import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
  type OnModuleDestroy,
  type OnModuleInit,
} from '@nestjs/common';
import { Queue, Worker } from 'bullmq';
import { certificatePdf, type CertificatePdfInput } from './certificate.pdf';
import { randomUUID } from 'node:crypto';
import { PinoLogger } from 'nestjs-pino';
import { EmailService } from '../auth/email.service';
import { ConfigService } from '@nestjs/config';
import type { AuthContext } from '../auth/auth.service';
import { AuditService, type AuditContext } from '../auth/audit.service';
import { PrismaService } from '../database/prisma.service';
import { Prisma } from '../generated/prisma/client';
import { OrganizationService } from '../organizations/organization.service';
import type { Environment } from '../config/environment';
import type {
  CertificatePageQuery,
  PassportVisibilityDto,
  RevokeCertificateDto,
  SaveCertificateTemplateDto,
} from './certificates.dto';
import { eligibleRegistrations, validCertificate } from './eligibility';

const templateView = (row: {
  id: string;
  eventId: string;
  name: string;
  body: string;
  learningHours: number;
  requiresEventCheckIn: boolean;
  requiredSessionIds: Prisma.JsonValue;
  active: boolean;
}) => ({
  ...row,
  requiredSessionIds: Array.isArray(row.requiredSessionIds) ? row.requiredSessionIds : [],
});
type PassportRow = {
  id: string;
  slug: string;
  userId: string;
  user: { name: string };
  settings: {
    passportId: string;
    profileVisible: boolean;
    eventsVisible: boolean;
    certificatesVisible: boolean;
    attendanceVisible: boolean;
    learningHoursVisible: boolean;
  };
};

@Injectable()
export class CertificatesService implements OnModuleInit, OnModuleDestroy {
  private queue!: Queue<{ certificateId: string }>;
  private worker!: Worker<{ certificateId: string }>;
  private timer?: ReturnType<typeof setInterval>;
  private pending?: Promise<void>;
  private stopping = false;
  constructor(
    private readonly db: PrismaService,
    private readonly orgs: OrganizationService,
    private readonly config: ConfigService<Environment, true>,
    private readonly audit: AuditService,
    private readonly emails: EmailService,
    private readonly logger: PinoLogger,
  ) {}

  private connection() {
    const url = new URL(this.config.get('REDIS_URL', { infer: true }));
    return {
      host: url.hostname,
      port: Number(url.port || 6379),
      username: decodeURIComponent(url.username) || undefined,
      password: decodeURIComponent(url.password) || undefined,
      db: Number(url.pathname.slice(1) || 0),
      tls: url.protocol === 'rediss:' ? {} : undefined,
      maxRetriesPerRequest: null,
    };
  }

  onModuleInit() {
    const name =
      'certificate-generation-' + this.config.get('AUTH_RATE_NAMESPACE', { infer: true });
    this.queue = new Queue(name, { connection: this.connection() });
    this.worker = new Worker(name, async (job) => this.generatePdf(job.data.certificateId), {
      connection: this.connection(),
      concurrency: 2,
    });
    this.queue.on('error', () => this.logger.warn('Certificate queue unavailable'));
    this.worker.on('error', () => this.logger.warn('Certificate worker unavailable'));
    this.timer = setInterval(() => {
      if (!this.stopping && !this.pending)
        this.pending = this.dispatch()
          .catch(() => this.logger.warn('Certificate dispatch temporarily unavailable'))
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
  }
  private async dispatch() {
    await this.db.certificate.updateMany({
      where: {
        status: 'PENDING',
        generationAttempts: { gte: 3 },
        generationLeaseUntil: { lt: new Date() },
      },
      data: { status: 'FAILED', generationLeaseUntil: null, generationLeaseToken: null },
    });
    const due = await this.db.certificate.findMany({
      where: {
        status: 'PENDING',
        revokedAt: null,
        generationAttempts: { lt: 3 },
        generationNextAttemptAt: { lte: new Date() },
        OR: [{ generationLeaseUntil: null }, { generationLeaseUntil: { lt: new Date() } }],
      },
      select: { id: true },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      take: 25,
    });
    await Promise.all(
      due.map(({ id }) =>
        this.queue.add(
          'generate',
          { certificateId: id },
          {
            jobId: id,
            attempts: 3,
            backoff: { type: 'exponential', delay: 500 },
            removeOnComplete: true,
            removeOnFail: true,
          },
        ),
      ),
    );
  }

  async templates(auth: AuthContext, organizationId: string, eventId: string) {
    return this.orgs.withTenant(auth, organizationId, 'events:read', async (tx) => {
      const event = await tx.event.findFirst({
        where: { id: eventId, organizationId },
        select: { id: true },
      });
      if (!event) throw new NotFoundException('Event not found');
      return {
        items: (
          await tx.certificateTemplate.findMany({
            where: { organizationId, eventId },
            orderBy: { createdAt: 'desc' },
          })
        ).map(templateView),
      };
    });
  }

  async createTemplate(
    auth: AuthContext,
    organizationId: string,
    eventId: string,
    input: SaveCertificateTemplateDto,
    context: AuditContext,
  ) {
    return this.orgs.withTenant(auth, organizationId, 'events:write', async (tx) => {
      const event = await tx.event.findFirst({
        where: { id: eventId, organizationId },
        select: { id: true, sessions: { select: { id: true } } },
      });
      if (!event) throw new NotFoundException('Event not found');
      const sessions = input.requiredSessionIds ?? [];
      if (
        !input.name.trim() ||
        !Number.isFinite(input.learningHours ?? 0) ||
        (input.learningHours ?? 0) < 0 ||
        (input.learningHours ?? 0) > 1000 ||
        new Set(sessions).size !== sessions.length
      )
        throw new BadRequestException('Invalid certificate rules');
      const valid = new Set(event.sessions.map((session) => session.id));
      if (sessions.some((id) => !valid.has(id)))
        throw new ConflictException('Required sessions must belong to this event');
      const row = await tx.certificateTemplate.create({
        data: {
          organizationId,
          eventId,
          name: input.name.trim(),
          body: input.body?.trim() ?? '',
          learningHours: input.learningHours ?? 0,
          requiresEventCheckIn: input.requiresEventCheckIn ?? true,
          requiredSessionIds: sessions,
        },
      });
      await this.audit.write(
        'CERTIFICATE_TEMPLATE_CREATED',
        auth.user.id,
        context,
        { eventId, templateId: row.id },
        tx,
        organizationId,
      );
      return templateView(row);
    });
  }

  async issueEligible(
    auth: AuthContext,
    organizationId: string,
    eventId: string,
    templateId: string,
    context: AuditContext,
  ) {
    return this.orgs.withTenant(auth, organizationId, 'events:write', async (tx) => {
      const template = await tx.certificateTemplate.findFirst({
        where: { id: templateId, eventId, organizationId, active: true },
        select: { id: true },
      });
      if (!template) throw new NotFoundException('Certificate template not found');
      // Set-based eligibility and insertion avoid a query/transaction per attendee.
      // PENDING rows remain the existing durable BullMQ generation intents.
      const [result] = await tx.$queryRaw<Array<{ queued: number }>>(Prisma.sql`
        WITH eligible AS (${eligibleRegistrations({ templateId, eventId, organizationId })}),
        retried AS (UPDATE "Certificate" c SET "status"='PENDING', "generationAttempts"=0,
          "generationLeaseToken"=NULL, "generationLeaseUntil"=NULL, "generationNextAttemptAt"=NOW(),
          "recipientName"=e."attendeeName", "eventTitle"=e."title", "learningHours"=e."learningHours", "updatedAt"=NOW()
          FROM eligible e WHERE c."registrationId"=e."id" AND c."templateId"=e."templateId"
          AND c."organizationId"=e."organizationId" AND c."eventId"=e."eventId"
          AND c."status"='FAILED' AND c."revokedAt" IS NULL RETURNING c."id"),
        inserted AS (INSERT INTO "Certificate" ("id","verificationId","organizationId","eventId","registrationId","templateId","recipientName","eventTitle","learningHours","updatedAt")
          SELECT gen_random_uuid(),gen_random_uuid(),e."organizationId",e."eventId",e."id",e."templateId",e."attendeeName",e."title",e."learningHours",NOW() FROM eligible e
          ON CONFLICT ("registrationId","templateId") DO NOTHING RETURNING "id")
        SELECT ((SELECT COUNT(*) FROM retried)+(SELECT COUNT(*) FROM inserted))::int AS queued`);
      const queued = result?.queued ?? 0;
      await this.audit.write(
        'CERTIFICATES_ISSUANCE_REQUESTED',
        auth.user.id,
        context,
        { eventId, templateId, count: queued },
        tx,
        organizationId,
      );
      return { queued };
    });
  }

  private pdf(certificate: CertificatePdfInput) {
    return certificatePdf(certificate);
  }
  private async generatePdf(certificateId: string) {
    const certificate = await this.db.$transaction(async (tx) => {
      const rows = await tx.$queryRaw<
        Array<{ id: string }>
      >`SELECT "id" FROM "Certificate" WHERE "id" = ${certificateId}::uuid AND "status" = 'PENDING' AND "revokedAt" IS NULL AND "generationAttempts" < 3 AND "generationNextAttemptAt" <= NOW() AND ("generationLeaseUntil" IS NULL OR "generationLeaseUntil" < NOW()) FOR UPDATE SKIP LOCKED`;
      if (!rows[0]) return null;
      return tx.certificate.update({
        where: { id: certificateId },
        data: {
          generationAttempts: { increment: 1 },
          generationLeaseToken: randomUUID(),
          generationLeaseUntil: new Date(Date.now() + 60000),
        },
        include: {
          organization: { select: { name: true } },
          template: { select: { name: true, body: true } },
          registration: { select: { locale: true, user: { select: { locale: true } } } },
        },
      });
    });
    if (!certificate) return;
    try {
      const issuedAt = certificate.issuedAt ?? new Date();
      const pdfData = await this.pdf({
        ...certificate,
        issuedAt,
        locale: certificate.registration.user?.locale ?? certificate.registration.locale,
      });
      await this.db.$transaction(async (tx) => {
        await tx.$queryRaw`SELECT "id" FROM "Organization" WHERE "id" = ${certificate.organizationId}::uuid FOR SHARE`;
        await tx.$queryRaw`SELECT "id" FROM "Event" WHERE "id" = ${certificate.eventId}::uuid FOR SHARE`;
        const eligible = await tx.$queryRaw<Array<{ id: string }>>(
          eligibleRegistrations({
            templateId: certificate.templateId,
            registrationId: certificate.registrationId,
            eventId: certificate.eventId,
            organizationId: certificate.organizationId,
          }),
        );
        if (!eligible.length) {
          await tx.certificate.updateMany({
            where: {
              id: certificate.id,
              status: 'PENDING',
              generationLeaseToken: certificate.generationLeaseToken,
            },
            data: { status: 'FAILED', generationLeaseUntil: null, generationLeaseToken: null },
          });
          return;
        }
        const updated = await tx.certificate.updateMany({
          where: {
            id: certificate.id,
            revokedAt: null,
            status: 'PENDING',
            generationLeaseToken: certificate.generationLeaseToken,
          },
          data: {
            status: 'GENERATED',
            issuedAt,
            generatedAt: new Date(),
            pdfData: Uint8Array.from(pdfData),
            generationLeaseUntil: null,
            generationLeaseToken: null,
          },
        });
        if (updated.count)
          await this.emails.enqueueCertificate(tx, certificate.registrationId, certificate.id);
      });
    } catch (error) {
      await this.db.certificate.updateMany({
        where: {
          id: certificateId,
          revokedAt: null,
          status: 'PENDING',
          generationLeaseToken: certificate.generationLeaseToken,
        },
        data: {
          status: certificate.generationAttempts >= 3 ? 'FAILED' : 'PENDING',
          generationLeaseToken: null,
          generationLeaseUntil: null,
          generationNextAttemptAt: new Date(
            Date.now() + 500 * 2 ** (certificate.generationAttempts - 1),
          ),
        },
      });
      this.logger.warn({ certificateId }, 'Certificate generation failed; retry policy applied');
      throw error;
    }
  }

  async revoke(
    auth: AuthContext,
    organizationId: string,
    certificateId: string,
    input: RevokeCertificateDto,
    context: AuditContext,
  ) {
    if (!input.reason.trim()) throw new BadRequestException('A revocation reason is required');
    return this.orgs.withTenant(auth, organizationId, 'events:state', async (tx) => {
      const certificate = await tx.certificate.findFirst({
        where: { id: certificateId, organizationId },
      });
      if (!certificate) throw new NotFoundException('Certificate not found');
      if (certificate.status === 'REVOKED')
        throw new ConflictException('Certificate is already revoked');
      const row = await tx.certificate.update({
        where: { id: certificateId },
        data: { status: 'REVOKED', revokedAt: new Date(), revocationReason: input.reason.trim() },
      });
      await this.audit.write(
        'CERTIFICATE_REVOKED',
        auth.user.id,
        context,
        { certificateId },
        tx,
        organizationId,
      );
      return { id: row.id, status: row.status, revokedAt: row.revokedAt!.toISOString() };
    });
  }

  private async certificateRows(
    tx: Prisma.TransactionClient,
    filter: Prisma.Sql,
    query: CertificatePageQuery,
  ) {
    const limit = query.limit ?? 25;
    const rows = await tx.$queryRaw<
      Array<{
        id: string;
        verificationId: string;
        recipientName: string;
        eventTitle: string;
        organizationName: string;
        learningHours: number;
        status: string;
        issuedAt: Date | null;
        revokedAt: Date | null;
        valid: boolean;
      }>
    >(Prisma.sql`SELECT c."id",c."verificationId",c."recipientName",c."eventTitle",c."learningHours",
      o."name" AS "organizationName",c."status",c."issuedAt",c."revokedAt",(${validCertificate()}) AS valid
      FROM "Certificate" c JOIN "Organization" o ON o."id"=c."organizationId"
      JOIN "Registration" r ON r."id"=c."registrationId"
      WHERE ${filter} AND (${query.cursor ? Prisma.sql`(c."createdAt",c."id") < (SELECT c."createdAt",c."id" FROM "Certificate" c JOIN "Registration" r ON r."id"=c."registrationId" WHERE c."id"=${query.cursor}::uuid AND ${filter})` : Prisma.sql`true`})
      ORDER BY c."createdAt" DESC,c."id" DESC LIMIT ${limit + 1}`);
    return {
      items: rows.slice(0, limit).map((row) => ({
        ...row,
        issuedAt: row.issuedAt?.toISOString() ?? null,
        revokedAt: row.revokedAt?.toISOString() ?? null,
      })),
      nextCursor: rows.length > limit ? rows[limit - 1]!.id : null,
    };
  }
  async mine(auth: AuthContext, query: CertificatePageQuery = {}) {
    return this.orgs.withVerifiedActor(auth, (tx) =>
      this.certificateRows(tx, Prisma.sql`r."userId"=${auth.user.id}::uuid`, query),
    );
  }
  async organizationCertificates(
    auth: AuthContext,
    organizationId: string,
    eventId: string,
    query: CertificatePageQuery = {},
  ) {
    return this.orgs.withTenant(auth, organizationId, 'events:read', async (tx) => {
      if (!(await tx.event.count({ where: { id: eventId, organizationId } })))
        throw new NotFoundException('Event not found');
      return this.certificateRows(
        tx,
        Prisma.sql`c."organizationId"=${organizationId}::uuid AND c."eventId"=${eventId}::uuid`,
        query,
      );
    });
  }
  async download(auth: AuthContext, certificateId: string) {
    return this.orgs.withVerifiedActor(auth, async (tx) => {
      const [row] = await tx.$queryRaw<Array<{ pdfData: Uint8Array; verificationId: string }>>(
        Prisma.sql`SELECT c."pdfData",c."verificationId" FROM "Certificate" c JOIN "Registration" r ON r."id"=c."registrationId" WHERE c."id"=${certificateId}::uuid AND r."userId"=${auth.user.id}::uuid AND ${validCertificate()}`,
      );
      if (!row?.pdfData) throw new NotFoundException('Certificate PDF is unavailable');
      return row;
    });
  }
  async verify(verificationId: string) {
    const [row] = await this.db.$queryRaw<
      Array<{
        recipientName: string;
        eventTitle: string;
        organizationName: string;
        issuedAt: Date | null;
        revokedAt: Date | null;
        valid: boolean;
      }>
    >(Prisma.sql`SELECT CASE WHEN c."issuedAt" IS NOT NULL THEN c."recipientName" ELSE '' END AS "recipientName",
      CASE WHEN c."issuedAt" IS NOT NULL THEN c."eventTitle" ELSE '' END AS "eventTitle",
      CASE WHEN c."issuedAt" IS NOT NULL THEN o."name" ELSE '' END AS "organizationName",
      c."issuedAt",c."revokedAt",(${validCertificate()}) AS valid FROM "Certificate" c
      JOIN "Organization" o ON o."id"=c."organizationId"
      WHERE c."verificationId"=${verificationId}::uuid AND (c."status"='REVOKED' OR (c."status"='GENERATED' AND c."generatedAt" IS NOT NULL AND c."issuedAt" IS NOT NULL))`);
    if (!row) throw new NotFoundException('Certificate not found');
    return {
      valid: row.valid,
      recipientName: row.recipientName,
      eventTitle: row.eventTitle,
      organizationName: row.organizationName,
      issuedAt: row.issuedAt?.toISOString() ?? null,
      revokedAt: row.revokedAt?.toISOString() ?? null,
    };
  }

  private async passport(tx: Prisma.TransactionClient, userId: string): Promise<PassportRow> {
    const current = await tx.eventPassport.upsert({
      where: { userId },
      create: {
        userId,
        slug: 'passport-' + randomUUID().replaceAll('-', '').slice(0, 24),
        settings: { create: {} },
      },
      update: {},
      include: { settings: true, user: { select: { name: true } } },
    });
    if (!current.settings) throw new ConflictException('Passport settings are unavailable');
    return { ...current, settings: current.settings };
  }
  private async passportData(
    tx: Prisma.TransactionClient,
    passport: PassportRow,
    query: CertificatePageQuery = {},
    publicOnly = false,
  ) {
    const limit = query.limit ?? 25;
    const settings = passport.settings;
    const includeCertificates = !publicOnly || settings.certificatesVisible;
    const includeAttendance = !publicOnly || settings.eventsVisible || settings.attendanceVisible;
    const includeHours = !publicOnly || settings.learningHoursVisible;
    const certificateFilter = Prisma.sql`r."userId"=${passport.userId}::uuid AND ${validCertificate(publicOnly)}`;
    const certificates = includeCertificates
      ? await tx.$queryRaw<
          Array<{
            id: string;
            eventTitle: string;
            issuedAt: Date;
            learningHours: number;
            verificationId: string;
          }>
        >(Prisma.sql`
      SELECT c."id",c."eventTitle",c."issuedAt",c."learningHours",c."verificationId"
      FROM "Certificate" c JOIN "Registration" r ON r."id"=c."registrationId"
      WHERE ${certificateFilter} AND (${query.certificateCursor ? Prisma.sql`(c."issuedAt",c."id") < (SELECT c."issuedAt",c."id" FROM "Certificate" c JOIN "Registration" r ON r."id"=c."registrationId" WHERE c."id"=${query.certificateCursor}::uuid AND ${certificateFilter})` : Prisma.sql`true`})
      ORDER BY c."issuedAt" DESC,c."id" DESC LIMIT ${limit + 1}`)
      : [];
    const hours = includeHours
      ? await tx.$queryRaw<
          Array<{ total: number }>
        >(Prisma.sql`SELECT COALESCE(SUM(c."learningHours"),0)::float8 AS total
      FROM "Certificate" c JOIN "Registration" r ON r."id"=c."registrationId"
      WHERE ${certificateFilter}`)
      : [];
    // A registration alone is not a verified achievement. Staff-recorded event
    // or session attendance must exist, and revoked/cancelled sources disappear.
    const attendanceQuery = Prisma.sql`SELECT e."id",e."title",e."endsAt",proof."checkedAt"
      FROM "Registration" r JOIN "Ticket" k ON k."registrationId"=r."id"
      JOIN "Event" e ON e."id"=r."eventId" JOIN "Organization" o ON o."id"=e."organizationId"
      JOIN LATERAL (SELECT MIN(recorded) AS "checkedAt" FROM (
        SELECT ci."createdAt" AS recorded FROM "CheckIn" ci WHERE ci."ticketId"=k."id" AND ci."eventId"=e."id"
        UNION ALL SELECT sa."createdAt" FROM "SessionAttendance" sa JOIN "EventSession" es ON es."id"=sa."sessionId" WHERE sa."ticketId"=k."id" AND es."eventId"=e."id"
      ) evidence) proof ON proof."checkedAt" IS NOT NULL
      WHERE r."userId"=${passport.userId}::uuid AND r."status"='CONFIRMED' AND k."revokedAt" IS NULL
      AND e."status" <> 'CANCELLED' AND e."endsAt" <= NOW() AND o."archivedAt" IS NULL
      AND (${publicOnly ? Prisma.sql`e."visibility"='PUBLIC' AND e."moderationBlockedAt" IS NULL AND e."status"='PUBLISHED' AND o."approvalStatus"='APPROVED'` : Prisma.sql`true`})`;
    const attendance = includeAttendance
      ? await tx.$queryRaw<
          Array<{ id: string; title: string; endsAt: Date; checkedAt: Date }>
        >(Prisma.sql`WITH attended AS (${attendanceQuery}) SELECT * FROM attended
      WHERE ${query.attendanceCursor ? Prisma.sql`("endsAt","id") < (SELECT "endsAt","id" FROM attended WHERE "id"=${query.attendanceCursor}::uuid)` : Prisma.sql`true`}
      ORDER BY "endsAt" DESC,"id" DESC LIMIT ${limit + 1}`)
      : [];
    const [count] = includeAttendance
      ? await tx.$queryRaw<Array<{ total: number }>>(
          Prisma.sql`SELECT COUNT(*)::int AS total FROM (${attendanceQuery}) attended`,
        )
      : [];
    return {
      slug: passport.slug,
      name: passport.user.name,
      settings: {
        profileVisible: passport.settings.profileVisible,
        eventsVisible: passport.settings.eventsVisible,
        certificatesVisible: passport.settings.certificatesVisible,
        attendanceVisible: passport.settings.attendanceVisible,
        learningHoursVisible: passport.settings.learningHoursVisible,
      },
      certificates: certificates.slice(0, limit).map((x) => ({
        ...x,
        issuedAt: x.issuedAt?.toISOString() ?? null,
      })),
      completedEvents: attendance.slice(0, limit).map((x) => ({
        title: x.title,
        completedAt: x.endsAt.toISOString(),
      })),
      attendance: attendance.slice(0, limit).map((x) => ({
        title: x.title,
        checkedInAt: x.checkedAt.toISOString(),
      })),
      completedEventsCount: count?.total ?? 0,
      learningHours: hours[0]?.total ?? 0,
      nextCertificateCursor: certificates.length > limit ? certificates[limit - 1]!.id : null,
      nextAttendanceCursor: attendance.length > limit ? attendance[limit - 1]!.id : null,
    };
  }
  async myPassport(auth: AuthContext, query: CertificatePageQuery = {}) {
    return this.orgs.withVerifiedActor(auth, async (tx) =>
      this.passportData(tx, await this.passport(tx, auth.user.id), query),
    );
  }
  async updatePassport(auth: AuthContext, input: PassportVisibilityDto) {
    return this.orgs.withVerifiedActor(auth, async (tx) => {
      const passport = await this.passport(tx, auth.user.id);
      await tx.passportVisibilitySettings.update({
        where: { passportId: passport.id },
        data: {
          profileVisible: input.profileVisible,
          eventsVisible: input.eventsVisible,
          certificatesVisible: input.certificatesVisible,
          attendanceVisible: input.attendanceVisible,
          learningHoursVisible: input.learningHoursVisible,
        },
      });
      return this.passportData(tx, await this.passport(tx, auth.user.id));
    });
  }
  async publicPassport(slug: string, query: CertificatePageQuery = {}) {
    if (!/^[a-z0-9-]{1,80}$/.test(slug)) throw new NotFoundException('Passport not found');
    return this.db.$transaction(async (tx) => {
      const passport = await tx.eventPassport.findUnique({
        where: { slug, user: { status: 'ACTIVE', emailVerifiedAt: { not: null } } },
        include: { settings: true, user: { select: { name: true } } },
      });
      if (!passport?.settings?.profileVisible) throw new NotFoundException('Passport not found');
      const data = await this.passportData(tx, passport as PassportRow, query, true);
      return {
        slug: data.slug,
        name: data.name,
        certificates: passport.settings.certificatesVisible ? data.certificates : [],
        completedEvents: passport.settings.eventsVisible ? data.completedEvents : [],
        attendance: passport.settings.attendanceVisible ? data.attendance : [],
        learningHours: passport.settings.learningHoursVisible ? data.learningHours : null,
        completedEventsCount: passport.settings.eventsVisible ? data.completedEventsCount : 0,
        nextCertificateCursor: data.nextCertificateCursor,
        nextAttendanceCursor: data.nextAttendanceCursor,
      };
    });
  }
}

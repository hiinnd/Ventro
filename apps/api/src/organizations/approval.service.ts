import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  ServiceUnavailableException,
  Logger,
  type OnModuleInit,
  type OnModuleDestroy,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createHash, randomUUID } from 'node:crypto';
import sharp from 'sharp';
import type { Environment } from '../config/environment';
import { decryptEvidence, encryptEvidence } from './verification-crypto';
import { PrismaService } from '../database/prisma.service';
import { AuthService, type AuthContext } from '../auth/auth.service';
import { AuditService, type AuditContext } from '../auth/audit.service';
import { EmailService } from '../auth/email.service';
import { BillingService } from '../billing/billing.service';
import type { Prisma } from '../generated/prisma/client';
import { publicationInclude, validateEventPublication } from '../events/publication';
import { registrationSchemaIssue, requiredEvidence } from '@ventro/types';
import {
  approvalReviewView,
  approvedStatuses,
  notifyPublishedEventChange,
  invalidateOrganizationApproval,
} from './approval.policy';
import type { ApprovalDecisionDto, OrganizationVerificationDto } from './approval.dto';

const documentSelect = {
  id: true,
  kind: true,
  byteSize: true,
  createdAt: true,
  expiresAt: true,
  purgedAt: true,
} as const;
type ReviewStatus =
  'NOT_SUBMITTED' | 'PENDING' | 'APPROVED' | 'REJECTED' | 'INFORMATION_REQUIRED' | 'SUSPENDED';

@Injectable()
export class ApprovalService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(ApprovalService.name);
  private timer?: ReturnType<typeof setInterval>;
  private purgeTask?: Promise<void>;
  constructor(
    private readonly db: PrismaService,
    private readonly auth: AuthService,
    private readonly audit: AuditService,
    private readonly emails: EmailService,
    private readonly billing: BillingService,
    private readonly config: ConfigService<Environment, true>,
  ) {}

  onModuleInit() {
    const run = () => {
      if (!this.purgeTask)
        this.purgeTask = this.purgeExpired()
          .catch(() => {
            this.logger.error('Organization evidence retention cleanup failed');
          })
          .finally(() => {
            this.purgeTask = undefined;
          });
    };
    run();
    this.timer = setInterval(run, 3600000);
    this.timer.unref();
  }
  async onModuleDestroy() {
    if (this.timer) clearInterval(this.timer);
    await this.purgeTask;
  }

  async purgeExpired() {
    // Payloads only: retain decision metadata and audit history. Bounded work per run.
    const rows = await this.db.organizationVerificationDocument.findMany({
      where: { expiresAt: { lte: new Date() }, purgedAt: null },
      take: 100,
      select: { id: true },
    });
    if (rows.length)
      await this.db.organizationVerificationDocument.updateMany({
        where: {
          id: { in: rows.map((r) => r.id) },
          expiresAt: { lte: new Date() },
          purgedAt: null,
        },
        data: { encryptedData: null, purgedAt: new Date(), purgeReason: 'RETENTION_EXPIRED' },
      });
  }
  private key() {
    const key = this.config.get('ORGANIZATION_VERIFICATION_KEY', { infer: true });
    if (!key)
      throw new ServiceUnavailableException('Private verification storage is not configured');
    return key;
  }
  private pendingDays() {
    return this.config.get('ORGANIZATION_VERIFICATION_PENDING_DAYS', { infer: true });
  }
  private decisionDays() {
    return this.config.get('ORGANIZATION_VERIFICATION_DECISION_DAYS', { infer: true });
  }

  private async scope(tx: Prisma.TransactionClient, auth: AuthContext, id: string, write = false) {
    const actor = await this.auth.requireSession(tx, auth, true);
    await tx.$queryRaw`SELECT "id" FROM "Organization" WHERE "id"=${id}::uuid FOR UPDATE`;
    const row = await tx.organization.findFirst({
      where: {
        id,
        archivedAt: null,
        ...(!write && actor.user.platformRole === 'PLATFORM_ADMIN'
          ? {}
          : { members: { some: { userId: actor.user.id, role: 'OWNER' as const } } }),
      },
    });
    if (!row) throw new ForbiddenException('Access is not allowed');
    return row;
  }
  private async view(tx: Prisma.TransactionClient, id: string) {
    const org = await tx.organization.findUniqueOrThrow({ where: { id } });
    const documents = await tx.organizationVerificationDocument.findMany({
      where: { organizationId: id, purgedAt: null },
      select: documentSelect,
      orderBy: { createdAt: 'asc' },
    });
    return {
      organizationId: id,
      approvalStatus: org.approvalStatus,
      approvalReview: approvalReviewView(org),
      details: {
        organizationType: org.organizationType,
        legalName: org.legalName,
        countryCode: org.countryCode,
        registrationNumber: org.registrationNumber,
        affiliation: org.affiliation,
      },
      documents: documents.map(({ purgedAt, ...row }) => ({
        ...row,
        createdAt: row.createdAt.toISOString(),
        expiresAt: row.expiresAt.toISOString(),
        available: !purgedAt && row.expiresAt > new Date(),
      })),
      retention: { pendingDays: this.pendingDays(), decisionDays: this.decisionDays() },
    };
  }
  verification(auth: AuthContext, id: string) {
    return this.db.$transaction(async (tx) => {
      await this.scope(tx, auth, id);
      return this.view(tx, id);
    });
  }
  async invalidate(tx: Prisma.TransactionClient, id: string, actorId: string) {
    const before = await tx.organization.findUniqueOrThrow({ where: { id } });
    await invalidateOrganizationApproval(tx, id, actorId);
    const after = await tx.organization.findUniqueOrThrow({ where: { id } });
    if (after.approvalStatus !== before.approvalStatus)
      await this.notify(
        tx,
        'ORGANIZATION',
        id,
        id,
        after.approvalVersion,
        'NOT_SUBMITTED',
        after.name,
        'Organization identity or verification evidence changed; submit for review again.',
      );
  }
  saveVerification(
    auth: AuthContext,
    id: string,
    input: OrganizationVerificationDto,
    context: AuditContext,
  ) {
    return this.db.$transaction(async (tx) => {
      const before = await this.scope(tx, auth, id, true);
      if (
        Object.entries(input).some(([key, value]) => before[key as keyof typeof input] !== value)
      ) {
        await this.invalidate(tx, id, auth.user.id);
        await tx.organization.update({ where: { id }, data: input });
        await this.audit.write(
          'ORGANIZATION_VERIFICATION_DETAILS_UPDATED',
          auth.user.id,
          context,
          { fields: Object.keys(input) },
          tx,
          id,
        );
      }
      return this.view(tx, id);
    });
  }
  async uploadEvidence(
    auth: AuthContext,
    organizationId: string,
    kind: 'REGISTRATION' | 'AUTHORIZATION' | 'AFFILIATION',
    file: Express.Multer.File | undefined,
    context: AuditContext,
  ) {
    await this.db.$transaction((tx) => this.scope(tx, auth, organizationId, true));
    const key = this.key();
    if (
      !file?.buffer ||
      file.buffer.length > 2097152 ||
      !['image/png', 'image/jpeg', 'image/webp'].includes(file.mimetype)
    )
      throw new BadRequestException('Choose a valid, static PNG, JPEG or WebP image');
    let image: Buffer;
    try {
      const decoder = sharp(file.buffer, {
        limitInputPixels: 16000000,
        failOn: 'warning',
        animated: true,
      });
      const metadata = await decoder.metadata();
      if (!['png', 'jpeg', 'webp'].includes(metadata.format ?? '') || (metadata.pages ?? 1) !== 1)
        throw new Error('Invalid image');
      image = await decoder
        .rotate()
        .resize({ width: 2400, height: 2400, fit: 'inside', withoutEnlargement: true })
        .png()
        .toBuffer();
      if (image.length > 2097152) throw new Error('Image too large');
    } catch {
      throw new BadRequestException('Choose a valid, static PNG, JPEG or WebP image');
    }
    const digest = createHash('sha256').update(image).digest('hex');
    return this.db.$transaction(async (tx) => {
      await this.scope(tx, auth, organizationId, true);
      const previous = await tx.organizationVerificationDocument.findFirst({
        where: { organizationId, kind, purgedAt: null },
      });
      if (previous?.digest === digest && previous.expiresAt > new Date())
        return this.view(tx, organizationId);
      await this.invalidate(tx, organizationId, auth.user.id);
      await tx.organizationVerificationDocument.updateMany({
        where: { organizationId, kind, purgedAt: null },
        data: { encryptedData: null, purgedAt: new Date(), purgeReason: 'REPLACED' },
      });
      const id = randomUUID();
      await tx.organizationVerificationDocument.create({
        data: {
          id,
          organizationId,
          kind,
          digest,
          byteSize: image.length,
          encryptedData: encryptEvidence(key, organizationId, id, image),
          expiresAt: new Date(Date.now() + this.pendingDays() * 86400000),
        },
      });
      await this.audit.write(
        'ORGANIZATION_VERIFICATION_EVIDENCE_UPLOADED',
        auth.user.id,
        context,
        { documentId: id, kind },
        tx,
        organizationId,
      );
      return this.view(tx, organizationId);
    });
  }
  downloadEvidence(auth: AuthContext, organizationId: string, id: string, context: AuditContext) {
    return this.db.$transaction(async (tx) => {
      await this.scope(tx, auth, organizationId);
      const row = await tx.organizationVerificationDocument.findFirst({
        where: { id, organizationId, purgedAt: null, expiresAt: { gt: new Date() } },
      });
      if (!row?.encryptedData) throw new NotFoundException('Document unavailable');
      const image = decryptEvidence(this.key(), organizationId, id, row.encryptedData);
      await this.audit.write(
        'ORGANIZATION_VERIFICATION_EVIDENCE_ACCESSED',
        auth.user.id,
        context,
        { documentId: id },
        tx,
        organizationId,
      );
      return image;
    });
  }
  removeEvidence(auth: AuthContext, organizationId: string, id: string, context: AuditContext) {
    return this.db.$transaction(async (tx) => {
      await this.scope(tx, auth, organizationId, true);
      const row = await tx.organizationVerificationDocument.findFirst({
        where: { id, organizationId, purgedAt: null },
      });
      if (!row) throw new NotFoundException('Document unavailable');
      await this.invalidate(tx, organizationId, auth.user.id);
      await tx.organizationVerificationDocument.update({
        where: { id },
        data: { encryptedData: null, purgedAt: new Date(), purgeReason: 'OWNER_REMOVED' },
      });
      await this.audit.write(
        'ORGANIZATION_VERIFICATION_EVIDENCE_REMOVED',
        auth.user.id,
        context,
        { documentId: id },
        tx,
        organizationId,
      );
      return this.view(tx, organizationId);
    });
  }
  private async validateDossier(tx: Prisma.TransactionClient, id: string) {
    const row = await tx.organization.findUniqueOrThrow({ where: { id } });
    if (
      !row.organizationType ||
      row.legalName.trim().length < 2 ||
      !/^[A-Z]{2}$/.test(row.countryCode) ||
      row.description.trim().length < 20 ||
      !row.contactEmail ||
      !row.website
    )
      throw new BadRequestException('Complete the organization profile and verification details');
    const kind = requiredEvidence(row.organizationType);
    if (
      (kind === 'REGISTRATION' && !row.registrationNumber.trim()) ||
      (kind !== 'REGISTRATION' && row.affiliation.trim().length < 5)
    )
      throw new BadRequestException(
        'Provide the required organization registration or affiliation details',
      );
    if (
      !(await tx.organizationVerificationDocument.count({
        where: {
          organizationId: id,
          kind,
          purgedAt: null,
          expiresAt: { gt: new Date() },
          encryptedData: { not: null },
        },
      }))
    )
      throw new BadRequestException('Upload the required unexpired organization evidence');
  }

  private async notify(
    tx: Prisma.TransactionClient,
    target: 'ORGANIZATION' | 'EVENT',
    id: string,
    organizationId: string,
    version: number,
    status: ReviewStatus,
    title: string,
    reason?: string,
  ) {
    const recipients = await tx.user.findMany({
      where: {
        status: 'ACTIVE',
        emailVerifiedAt: { not: null },
        ...(status === 'PENDING'
          ? {
              OR: [
                { platformRole: 'PLATFORM_ADMIN' as const },
                { memberships: { some: { organizationId, role: 'OWNER' as const } } },
              ],
            }
          : {
              memberships: { some: { organizationId, role: 'OWNER' } },
            }),
      },
      select: { id: true, name: true, email: true, locale: true, platformRole: true },
    });
    for (const recipient of recipients)
      await this.emails.enqueueApproval(tx, recipient, {
        target,
        targetId: id,
        organizationId,
        version,
        status,
        title,
        reason:
          status === 'NOT_SUBMITTED'
            ? recipient.locale === 'ar'
              ? 'تغيّرت بيانات المؤسسة أو إثباتاتها؛ أعد الإرسال للمراجعة.'
              : 'Organization details or evidence changed; submit for review again.'
            : reason,
        recipientRole:
          status === 'PENDING' && recipient.platformRole === 'PLATFORM_ADMIN'
            ? 'ADMIN'
            : 'ORGANIZER',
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
      if (row.approvalStatus === 'SUSPENDED')
        throw new ForbiddenException(
          'Only a platform administrator can restore a suspended organization',
        );
      if (row.approvalStatus === 'PENDING' || row.approvalStatus === 'APPROVED')
        return { approvalStatus: row.approvalStatus, approvalReview: approvalReviewView(row) };
      await this.validateDossier(tx, id);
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

  // Reuse the same verification suspension for legacy archive and event moderation actions.
  async suspendOrganization(
    tx: Prisma.TransactionClient,
    auth: AuthContext,
    id: string,
    reason: string,
    context: AuditContext,
  ) {
    const actor = await this.auth.requireSession(tx, auth, true);
    if (actor.user.platformRole !== 'PLATFORM_ADMIN')
      throw new ForbiddenException('Access is not allowed');
    await tx.$queryRaw`SELECT "id" FROM "Organization" WHERE "id"=${id}::uuid FOR UPDATE`;
    const row = await tx.organization.findUniqueOrThrow({ where: { id } });
    if (row.approvalStatus === 'SUSPENDED') return;
    const saved = await tx.organization.update({
      where: { id },
      data: {
        approvalStatus: 'SUSPENDED',
        approvalVersion: { increment: 1 },
        approvalReason: reason,
        approvalReviewedAt: new Date(),
        approvalReviewedById: actor.user.id,
      },
    });
    const cutoff = new Date(Date.now() + this.decisionDays() * 86400000);
    await tx.organizationVerificationDocument.updateMany({
      where: { organizationId: id, purgedAt: null, expiresAt: { gt: cutoff } },
      data: { expiresAt: cutoff },
    });
    await this.notify(
      tx,
      'ORGANIZATION',
      id,
      id,
      saved.approvalVersion,
      'SUSPENDED',
      saved.name,
      reason,
    );
    await this.audit.write(
      'ORGANIZATION_APPROVAL_SUSPENDED',
      actor.user.id,
      context,
      { targetId: id, version: saved.approvalVersion, previousStatus: row.approvalStatus, reason },
      tx,
      id,
    );
  }

  // The caller holds the live actor, organization and event mutation locks.
  async publishEvent(
    tx: Prisma.TransactionClient,
    auth: AuthContext,
    organizationId: string,
    id: string,
    context: AuditContext,
  ) {
    const org = await tx.organization.findUniqueOrThrow({ where: { id: organizationId } });
    if (!approvedStatuses.some((status) => status === org.approvalStatus) || org.archivedAt)
      throw new ConflictException('The organization must be approved before publishing events');
    const row = await tx.event.findFirst({
      where: { id, organizationId },
      include: publicationInclude,
    });
    if (!row) throw new NotFoundException('Event not found');
    if (row.moderationBlockedAt || row.status === 'CANCELLED')
      throw new ConflictException('This event cannot be published');
    if (row.status === 'PUBLISHED') return;
    await this.billing.assertPublish(tx, organizationId);
    validateEventPublication(row);
    if (row.startsAt! <= new Date())
      throw new BadRequestException('Event must start in the future');
    if (
      row.capacity !== null &&
      row.capacity <
        (await tx.registration.count({
          where: { eventId: id, status: 'CONFIRMED' },
        }))
    )
      throw new ConflictException('Capacity cannot be lower than confirmed registrations');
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
    await tx.event.update({
      where: { id },
      data: { status: 'PUBLISHED', publishedAt: row.publishedAt ?? new Date() },
    });
    await notifyPublishedEventChange(tx, id, auth.user.id, 'PUBLISHED');
    await this.audit.write(
      'EVENT_PUBLICATION_CONFIRMED',
      auth.user.id,
      context,
      { eventId: id },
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
      if (target === 'EVENT')
        throw new ConflictException('Event approval is no longer required; use event moderation');
      const organizationId = id;
      await tx.$queryRaw`SELECT "id" FROM "Organization" WHERE "id"=${id}::uuid FOR UPDATE`;
      const org = await tx.organization.findUnique({ where: { id } });
      if (!org || org.archivedAt) throw new ConflictException('Organization is unavailable');
      const row = org;
      if (row.approvalVersion !== input.version)
        throw new ConflictException('The review request has changed. Reload before deciding.');
      if (input.decision === 'SUSPEND') {
        if (row.approvalStatus === 'SUSPENDED')
          throw new ConflictException('This decision is already recorded');
        await this.suspendOrganization(tx, auth, id, input.reason, context);
        return { approvalStatus: 'SUSPENDED' as const };
      }
      if (input.decision === 'APPROVE' && !['PENDING', 'SUSPENDED'].includes(row.approvalStatus))
        throw new ConflictException('A submitted review request is required');
      if (
        input.decision === 'REJECT' &&
        !['PENDING', 'INFORMATION_REQUIRED'].includes(row.approvalStatus)
      )
        throw new ConflictException('A submitted review request is required');
      if (input.decision === 'APPROVE') await this.validateDossier(tx, id);
      const status = {
        APPROVE: 'APPROVED',
        REJECT: 'REJECTED',
        REQUEST_INFORMATION: 'INFORMATION_REQUIRED',
        SUSPEND: 'SUSPENDED',
      }[input.decision] as ReviewStatus;
      if (status === row.approvalStatus)
        throw new ConflictException('This decision is already recorded');
      const saved = await tx.organization.update({
        where: { id },
        data: {
          approvalStatus: status,
          approvalVersion: { increment: 1 },
          approvalReviewedAt: new Date(),
          approvalReviewedById: actor.user.id,
          approvalReason: input.reason,
        },
      });
      if (['APPROVED', 'REJECTED', 'SUSPENDED'].includes(status)) {
        const cutoff = new Date(Date.now() + this.decisionDays() * 86400000);
        await tx.organizationVerificationDocument.updateMany({
          where: { organizationId: id, purgedAt: null, expiresAt: { gt: cutoff } },
          data: { expiresAt: cutoff },
        });
      }
      const title = org.name;
      await this.notify(
        tx,
        target,
        id,
        organizationId,
        saved.approvalVersion,
        status,
        title,
        input.reason,
      );
      await this.audit.write(
        target + '_APPROVAL_' + status,
        actor.user.id,
        context,
        {
          targetId: id,
          version: saved.approvalVersion,
          previousStatus: row.approvalStatus,
          reason: input.reason,
        },
        tx,
        organizationId,
      );
      return { approvalStatus: status };
    });
  }
}

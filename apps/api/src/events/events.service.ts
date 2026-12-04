import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { createHash, randomUUID } from 'node:crypto';
import sharp from 'sharp';
import type { AuthContext } from '../auth/auth.service';
import type { AuditContext } from '../auth/audit.service';
import { AuditService } from '../auth/audit.service';
import { EmailService } from '../auth/email.service';
import { PrismaService } from '../database/prisma.service';
import { EventVisibility, Prisma } from '../generated/prisma/client';
import { OrganizationService } from '../organizations/organization.service';
import { BillingService } from '../billing/billing.service';
import { ApprovalService } from '../organizations/approval.service';
import {
  approvalReviewView,
  approvedPublicationWhere,
  invalidateEventApproval,
} from '../organizations/approval.policy';
import type { EventDraftDto, PublicEventQuery } from './event.dto';

const include = {
  category: { select: { name: true } },
  media: { where: { kind: 'COVER' as const }, select: { digest: true } },
  speakers: { orderBy: { position: 'asc' as const } },
  sessions: { orderBy: { position: 'asc' as const } },
} satisfies Prisma.EventInclude;
type Row = Prisma.EventGetPayload<{ include: typeof include }>;
const view = (event: Row) => ({
  ...event,
  approvalReview: approvalReviewView(event),
  approvalRequestedById: undefined,
  approvalReviewedById: undefined,
  approvalVersion: undefined,
  approvalRequestedAt: undefined,
  approvalReviewedAt: undefined,
  approvalReason: undefined,
  category: event.category?.name ?? null,
  coverDigest: event.media[0]?.digest ?? null,
  startsAt: event.startsAt?.toISOString() ?? null,
  endsAt: event.endsAt?.toISOString() ?? null,
  registrationDeadline: event.registrationDeadline?.toISOString() ?? null,
  publishedAt: event.publishedAt?.toISOString() ?? null,
  cancelledAt: event.cancelledAt?.toISOString() ?? null,
  updatedAt: event.updatedAt.toISOString(),
  speakers: event.speakers.map((x) => ({ ...x, createdAt: undefined })),
  sessions: event.sessions.map((x) => ({
    ...x,
    startsAt: x.startsAt.toISOString(),
    endsAt: x.endsAt.toISOString(),
    createdAt: undefined,
  })),
});
const slugify = (value: string) =>
  value
    .toLocaleLowerCase('en')
    .normalize('NFKD')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/(^-|-$)/g, '')
    .slice(0, 95) || 'event';
@Injectable()
export class EventsService {
  constructor(
    private readonly db: PrismaService,
    private readonly organizations: OrganizationService,
    private readonly audit: AuditService,
    private readonly emails: EmailService,
    private readonly billing: BillingService,
    private readonly approvals: ApprovalService,
  ) {}
  private lockEvent(tx: Prisma.TransactionClient, organizationId: string, id: string) {
    return tx.$queryRaw`SELECT "id" FROM "Event" WHERE "id" = ${id}::uuid AND "organizationId" = ${organizationId}::uuid FOR UPDATE`;
  }
  private async uniqueSlug(tx: Prisma.TransactionClient, title: string) {
    const base = slugify(title);
    for (let n = 0; n < 20; n++) {
      const slug = base + '-' + (n ? randomUUID().slice(0, 8) : randomUUID().slice(0, 8));
      if (!(await tx.event.findUnique({ where: { slug }, select: { id: true } }))) return slug;
    }
    throw new ConflictException('Unable to reserve event address');
  }
  private dates(input: EventDraftDto) {
    const start =
        input.startsAt === null ? null : input.startsAt ? new Date(input.startsAt) : undefined,
      end = input.endsAt === null ? null : input.endsAt ? new Date(input.endsAt) : undefined,
      deadline =
        input.registrationDeadline === null
          ? null
          : input.registrationDeadline
            ? new Date(input.registrationDeadline)
            : undefined;
    if (
      (start && Number.isNaN(+start)) ||
      (end && Number.isNaN(+end)) ||
      (deadline && Number.isNaN(+deadline))
    )
      throw new BadRequestException('Invalid schedule');
    if (start && end && end <= start)
      throw new BadRequestException('Event end must be after its start');
    if (start && deadline && deadline > start)
      throw new BadRequestException('Registration deadline must be before the event starts');
    return { start, end, deadline };
  }
  private validatePublish(row: Row) {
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
    for (let i = 0; i < ordered.length; i++) {
      const s = ordered[i]!;
      if (
        !s.title.trim() ||
        s.endsAt <= s.startsAt ||
        s.startsAt < row.startsAt ||
        s.endsAt > row.endsAt ||
        (i && s.startsAt < ordered[i - 1]!.endsAt)
      )
        throw new BadRequestException(
          'Agenda sessions must be non-overlapping and within the event schedule',
        );
    }
  }
  private async detail(tx: Prisma.TransactionClient, id: string) {
    return view(await tx.event.findUniqueOrThrow({ where: { id }, include }));
  }
  async create(auth: AuthContext, organizationId: string, context: AuditContext) {
    return this.organizations.withTenant(auth, organizationId, 'events:write', async (tx) => {
      const event = await tx.event.create({
        data: { organizationId, slug: await this.uniqueSlug(tx, 'untitled-event') },
        include,
      });
      await this.audit.write(
        'EVENT_CREATED',
        auth.user.id,
        context,
        { eventId: event.id },
        tx,
        organizationId,
      );
      return view(event);
    });
  }
  async list(
    auth: AuthContext,
    organizationId: string,
    page: number,
    permission: 'events:read' | 'checkin:read' = 'events:read',
  ) {
    return this.organizations.withTenant(auth, organizationId, permission, async (tx) => {
      const where = { organizationId };
      const rows = await tx.event.findMany({
        where,
        include,
        orderBy: [{ updatedAt: 'desc' }, { id: 'desc' }],
        skip: (page - 1) * 25,
        take: 25,
      });
      const total = await tx.event.count({ where });
      return { items: rows.map(view), total, page, pageSize: 25 };
    });
  }
  async get(auth: AuthContext, organizationId: string, id: string) {
    return this.organizations.withTenant(auth, organizationId, 'events:read', async (tx) => {
      const event = await tx.event.findFirst({ where: { id, organizationId }, include });
      if (!event) throw new NotFoundException('Event not found');
      return view(event);
    });
  }
  async save(
    auth: AuthContext,
    organizationId: string,
    id: string,
    input: EventDraftDto,
    context: AuditContext,
  ) {
    return this.organizations.withTenant(auth, organizationId, 'events:write', async (tx) => {
      await this.lockEvent(tx, organizationId, id);
      const current = await tx.event.findFirst({ where: { id, organizationId }, include });
      if (!current) throw new NotFoundException('Event not found');
      if (current.status === 'CANCELLED')
        throw new ConflictException('Cancelled events cannot be edited');
      const d = this.dates({
        ...input,
        startsAt: input.startsAt === undefined ? current.startsAt?.toISOString() : input.startsAt,
        endsAt: input.endsAt === undefined ? current.endsAt?.toISOString() : input.endsAt,
        registrationDeadline:
          input.registrationDeadline === undefined
            ? current.registrationDeadline?.toISOString()
            : input.registrationDeadline,
      });
      if (input.onlineUrl) {
        const url = new URL(input.onlineUrl);
        if (url.username || url.password)
          throw new BadRequestException('Online URLs cannot contain credentials');
      }
      if (
        input.capacity !== undefined &&
        input.capacity !== null &&
        input.capacity <
          (await tx.registration.count({ where: { eventId: id, status: 'CONFIRMED' } }))
      )
        throw new ConflictException('Capacity cannot be lower than confirmed registrations');
      let categoryId = current.categoryId;
      if (input.category !== undefined) {
        const name = input.category.trim();
        categoryId = name
          ? (
              await tx.eventCategory.upsert({
                where: { organizationId_name: { organizationId, name } },
                create: { organizationId, name },
                update: {},
              })
            ).id
          : null;
      }
      const speakers = input.speakers;
      const data: Prisma.EventUpdateInput = {
        ...(input.title !== undefined ? { title: input.title.trim() } : {}),
        ...(input.description !== undefined ? { description: input.description.trim() } : {}),
        ...(input.visibility !== undefined ? { visibility: input.visibility } : {}),
        ...(input.locationType !== undefined ? { locationType: input.locationType } : {}),
        ...(input.venue !== undefined ? { venue: input.venue.trim() } : {}),
        ...(input.onlineUrl !== undefined ? { onlineUrl: input.onlineUrl.trim() } : {}),
        ...(input.timezone !== undefined ? { timezone: input.timezone.trim() } : {}),
        ...(input.capacity !== undefined ? { capacity: input.capacity } : {}),
        ...(input.startsAt !== undefined ? { startsAt: d.start } : {}),
        ...(input.endsAt !== undefined ? { endsAt: d.end } : {}),
        ...(input.registrationDeadline !== undefined ? { registrationDeadline: d.deadline } : {}),
        category: categoryId ? { connect: { id: categoryId } } : { disconnect: true },
      };
      await tx.event.update({ where: { id }, data });
      if (speakers !== undefined) {
        const ids = speakers.flatMap((s) => (s.id ? [s.id] : []));
        if (
          new Set(ids).size !== ids.length ||
          ids.some((speakerId) => !current.speakers.some((s) => s.id === speakerId))
        )
          throw new BadRequestException('Invalid speaker identity');
        await tx.eventSpeaker.deleteMany({ where: { eventId: id, id: { notIn: ids } } });
        for (const [position, s] of speakers.entries()) {
          const speaker = {
            eventId: id,
            name: s.name.trim(),
            title: s.title?.trim() ?? '',
            bio: s.bio?.trim() ?? '',
            position,
          };
          if (s.id) await tx.eventSpeaker.update({ where: { id: s.id }, data: speaker });
          else await tx.eventSpeaker.create({ data: speaker });
        }
      }
      if (input.sessions !== undefined) {
        const speakerRows = await tx.eventSpeaker.findMany({
          where: { eventId: id },
          orderBy: { position: 'asc' },
        });
        const ids = input.sessions.flatMap((s) => (s.id ? [s.id] : []));
        if (
          new Set(ids).size !== ids.length ||
          ids.some((id) => !current.sessions.some((s) => s.id === id))
        )
          throw new BadRequestException('Invalid session identity');
        const removed = current.sessions.filter((s) => !ids.includes(s.id)).map((s) => s.id);
        const templates = await tx.certificateTemplate.findMany({
          where: { eventId: id },
          select: { requiredSessionIds: true },
        });
        if (
          (await tx.sessionAttendance.count({ where: { sessionId: { in: removed } } })) ||
          templates.some(
            (t) =>
              Array.isArray(t.requiredSessionIds) &&
              t.requiredSessionIds.some((x) => removed.includes(String(x))),
          )
        )
          throw new ConflictException('Referenced sessions cannot be removed');
        await tx.eventSession.deleteMany({ where: { eventId: id, id: { in: removed } } });
        for (const [position, s] of input.sessions.entries()) {
          if (
            new Date(s.endsAt) <= new Date(s.startsAt) ||
            (s.speakerIndex !== undefined && !speakerRows[s.speakerIndex])
          )
            throw new BadRequestException('Invalid agenda schedule or speaker');
          const data = {
            eventId: id,
            title: s.title.trim(),
            description: s.description?.trim() ?? '',
            startsAt: new Date(s.startsAt),
            endsAt: new Date(s.endsAt),
            position,
            speakerId:
              s.speakerIndex === undefined ? null : (speakerRows[s.speakerIndex]?.id ?? null),
          };
          if (s.id) await tx.eventSession.update({ where: { id: s.id }, data });
          else await tx.eventSession.create({ data });
        }
      }
      const saved = await tx.event.findUniqueOrThrow({ where: { id }, include });
      if (saved.status === 'PUBLISHED') this.validatePublish(saved);
      // Notify only when participant-facing details actually changed, not every draft save.
      const attendeeDetails = (event: Row) =>
        JSON.stringify({
          title: event.title,
          description: event.description,
          categoryId: event.categoryId,
          visibility: event.visibility,
          capacity: event.capacity,
          registrationDeadline: event.registrationDeadline,
          startsAt: event.startsAt,
          endsAt: event.endsAt,
          timezone: event.timezone,
          locationType: event.locationType,
          venue: event.venue,
          onlineUrl: event.onlineUrl,
          speakers: event.speakers.map(({ name, title, bio }) => ({ name, title, bio })),
          sessions: event.sessions.map(({ title, description, startsAt, endsAt, speakerId }) => ({
            title,
            description,
            startsAt,
            endsAt,
            speakerId,
          })),
        });
      if (attendeeDetails(saved) !== attendeeDetails(current))
        await invalidateEventApproval(tx, id, auth.user.id);
      await this.audit.write(
        'EVENT_DRAFT_SAVED',
        auth.user.id,
        context,
        { eventId: id },
        tx,
        organizationId,
      );
      return this.detail(tx, id);
    });
  }
  async transition(
    auth: AuthContext,
    organizationId: string,
    id: string,
    action: 'publish' | 'unpublish' | 'cancel',
    context: AuditContext,
  ) {
    const permission =
      action === 'cancel' || action === 'unpublish' ? 'events:state' : 'events:publish';
    return this.organizations.withTenant(auth, organizationId, permission, async (tx) => {
      await this.lockEvent(tx, organizationId, id);
      const row = await tx.event.findFirst({ where: { id, organizationId }, include });
      if (!row) throw new NotFoundException('Event not found');
      if (row.status === 'CANCELLED')
        throw new ConflictException('Cancelled events cannot change state');
      if (action === 'publish') {
        if (row.moderationBlockedAt)
          throw new ConflictException('Event blocked by platform moderation');
        if (row.status !== 'PUBLISHED' && row.approvalStatus !== 'PENDING')
          await this.billing.assertPublish(tx, organizationId);
        await this.approvals.requestEvent(tx, auth, organizationId, id, context);
      } else if (action === 'unpublish') {
        if (row.status !== 'PUBLISHED')
          throw new ConflictException('Only published events can be unpublished');
        await tx.event.update({ where: { id }, data: { status: 'UNPUBLISHED' } });
        await invalidateEventApproval(tx, id, auth.user.id);
      } else {
        const cancelledAt = new Date();
        await tx.event.update({
          where: { id },
          data: { status: 'CANCELLED', cancelledAt },
        });
        await tx.registration.updateMany({
          where: { eventId: id, status: 'CONFIRMED' },
          data: { status: 'CANCELLED' },
        });
        await tx.ticket.updateMany({
          where: { registration: { eventId: id }, revokedAt: null },
          data: {
            revokedAt: cancelledAt,
            guestAccessHash: null,
            guestAccessExpiresAt: null,
            guestAccessEncrypted: null,
          },
        });
        await this.emails.enqueueCampaign(tx, id, 'EVENT_CANCELLED', 'cancel');
      }
      await this.audit.write(
        action === 'publish' ? 'EVENT_REVIEW_SUBMITTED' : 'EVENT_' + action.toUpperCase(),
        auth.user.id,
        context,
        { eventId: id },
        tx,
        organizationId,
      );
      return this.detail(tx, id);
    });
  }
  async duplicate(auth: AuthContext, organizationId: string, id: string, context: AuditContext) {
    return this.organizations.withTenant(auth, organizationId, 'events:write', async (tx) => {
      const src = await tx.event.findFirst({ where: { id, organizationId }, include });
      if (!src) throw new NotFoundException('Event not found');
      const copy = await tx.event.create({
        data: {
          organizationId,
          categoryId: src.categoryId,
          title: src.title.slice(0, 173) + ' (copy)',
          description: src.description,
          slug: await this.uniqueSlug(tx, src.title + ' copy'),
          visibility: src.visibility,
          locationType: src.locationType,
          venue: src.venue,
          onlineUrl: src.onlineUrl,
          timezone: src.timezone,
          capacity: src.capacity,
          startsAt: src.startsAt,
          endsAt: src.endsAt,
          registrationDeadline: src.registrationDeadline,
        },
        include,
      });
      if (src.speakers.length)
        await tx.eventSpeaker.createMany({
          data: src.speakers.map((s, p) => ({
            eventId: copy.id,
            name: s.name,
            title: s.title,
            bio: s.bio,
            position: p,
          })),
        });
      const copiedSpeakers = await tx.eventSpeaker.findMany({
        where: { eventId: copy.id },
        orderBy: { position: 'asc' },
        select: { id: true },
      });
      if (src.sessions.length)
        await tx.eventSession.createMany({
          data: src.sessions.map((s, p) => ({
            eventId: copy.id,
            title: s.title,
            description: s.description,
            startsAt: s.startsAt,
            endsAt: s.endsAt,
            position: p,
            speakerId:
              s.speakerId === null
                ? null
                : (copiedSpeakers[src.speakers.findIndex((x) => x.id === s.speakerId)]?.id ?? null),
          })),
        });
      const form = await tx.registrationForm.findUnique({
        where: { eventId: id },
        include: { fields: true },
      });
      if (form)
        await tx.registrationForm.create({
          data: {
            eventId: copy.id,
            status: 'DRAFT',
            fields: {
              create: form.fields.map((f) => ({
                key: f.key,
                type: f.type,
                label: f.label,
                helpText: f.helpText,
                required: f.required,
                options: f.options ?? Prisma.JsonNull,
                visibilityRule: f.visibilityRule ?? Prisma.JsonNull,
                position: f.position,
              })),
            },
          },
        });
      const cover = await tx.eventMedia.findUnique({
        where: { eventId_kind: { eventId: id, kind: 'COVER' } },
      });
      if (cover)
        await tx.eventMedia.create({
          data: {
            eventId: copy.id,
            kind: 'COVER',
            data: cover.data,
            mimeType: cover.mimeType,
            digest: cover.digest,
          },
        });
      await this.audit.write(
        'EVENT_DUPLICATED',
        auth.user.id,
        context,
        { eventId: copy.id, sourceEventId: id },
        tx,
        organizationId,
      );
      return this.detail(tx, copy.id);
    });
  }
  async cover(
    auth: AuthContext,
    organizationId: string,
    id: string,
    file: Express.Multer.File,
    context: AuditContext,
  ) {
    return this.organizations.withTenant(auth, organizationId, 'events:write', async (tx) => {
      await this.lockEvent(tx, organizationId, id);
      if (!file || file.size > 2 * 1024 * 1024)
        throw new BadRequestException('Use a PNG, JPEG or WebP image up to 2 MiB');
      const event = await tx.event.findFirst({ where: { id, organizationId } });
      if (!event) throw new NotFoundException('Event not found');
      if (event.status === 'CANCELLED')
        throw new ConflictException('Cancelled events cannot be edited');
      let data: Buffer;
      try {
        const metadata = await sharp(file.buffer, {
          limitInputPixels: 16_000_000,
          animated: true,
        }).metadata();
        if (!['png', 'jpeg', 'webp'].includes(metadata.format ?? '') || (metadata.pages ?? 1) !== 1)
          throw new Error('Use a static PNG, JPEG or WebP');
        data = await sharp(file.buffer, { animated: false, limitInputPixels: 16_000_000 })
          .rotate()
          .resize(1600, 900, { fit: 'cover', withoutEnlargement: true })
          .png()
          .toBuffer();
      } catch {
        throw new BadRequestException('Invalid cover image');
      }
      if (data.length > 700 * 1024) throw new BadRequestException('Optimized cover is too large');
      const digest = createHash('sha256').update(data).digest('hex');
      const stored = new Uint8Array(data);
      const previous = await tx.eventMedia.findUnique({
        where: { eventId_kind: { eventId: id, kind: 'COVER' } },
        select: { digest: true },
      });
      if (previous?.digest !== digest) await invalidateEventApproval(tx, id, auth.user.id);
      await tx.eventMedia.upsert({
        where: { eventId_kind: { eventId: id, kind: 'COVER' } },
        create: { eventId: id, kind: 'COVER', data: stored, mimeType: 'image/png', digest },
        update: { data: stored, mimeType: 'image/png', digest },
      });
      await this.audit.write(
        'EVENT_COVER_UPDATED',
        auth.user.id,
        context,
        { eventId: id },
        tx,
        organizationId,
      );
      return this.detail(tx, id);
    });
  }
  async publicList(query: PublicEventQuery) {
    const q = query.q?.trim(),
      category = query.category?.trim();
    const where: Prisma.EventWhereInput = {
      ...approvedPublicationWhere,
      visibility: EventVisibility.PUBLIC,
      ...(q
        ? {
            OR: [
              { title: { contains: q, mode: 'insensitive' } },
              { description: { contains: q, mode: 'insensitive' } },
            ],
          }
        : {}),
      ...(category ? { category: { name: { equals: category, mode: 'insensitive' } } } : {}),
    };
    const [rows, total] = await Promise.all([
      this.db.event.findMany({
        where,
        include,
        orderBy: [{ startsAt: 'asc' }, { id: 'asc' }],
        skip: (query.page - 1) * 25,
        take: 25,
      }),
      this.db.event.count({ where }),
    ]);
    return {
      items: rows.map((row) => ({ ...view(row), approvalReview: undefined })),
      total,
      page: query.page,
      pageSize: 25,
    };
  }
  async publicDetail(slug: string) {
    const row = await this.db.event.findFirst({
      where: {
        slug,
        ...approvedPublicationWhere,
        visibility: 'PUBLIC',
      },
      include,
    });
    if (!row) throw new NotFoundException('Event not found');
    return { ...view(row), approvalReview: undefined };
  }
  async publicCover(slug: string) {
    const event = await this.db.event.findFirst({
      where: {
        slug,
        ...approvedPublicationWhere,
        visibility: 'PUBLIC',
      },
      select: { media: { where: { kind: 'COVER' }, select: { data: true, mimeType: true } } },
    });
    const cover = event?.media[0];
    if (!cover) throw new NotFoundException('Cover not found');
    return cover;
  }
}

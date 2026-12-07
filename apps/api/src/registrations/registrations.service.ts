import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { AuthService, type AuthContext } from '../auth/auth.service';
import { AuditService, type AuditContext } from '../auth/audit.service';
import { encryptPayload, normalizeEmail, randomToken, tokenHash } from '../auth/crypto';
import { EmailService } from '../auth/email.service';
import { PrismaService } from '../database/prisma.service';
import { Prisma } from '../generated/prisma/client';
import { evaluateRegistrationAnswers, registrationSchemaIssue } from '@ventro/types';
import type { Environment } from '../config/environment';
import { OrganizationService } from '../organizations/organization.service';
import { BillingService } from '../billing/billing.service';
import {
  approvedPublicationWhere,
  notifyPublishedEventChange,
} from '../organizations/approval.policy';
import type {
  RegistrationExportQuery,
  RegistrationListQuery,
  SaveFormDto,
  SubmitRegistrationDto,
} from './registration.dto';
import { attendeeCsv, MAX_EXPORT_ROWS } from './export';

const formInclude = {
  fields: { orderBy: { position: 'asc' as const } },
} satisfies Prisma.RegistrationFormInclude;
const formView = (form: Prisma.RegistrationFormGetPayload<{ include: typeof formInclude }>) => ({
  id: form.id,
  eventId: form.eventId,
  status: form.status,
  fields: form.fields.map((f) => ({
    id: f.id,
    key: f.key,
    type: f.type,
    label: f.label,
    helpText: f.helpText,
    required: f.required,
    options: f.options,
    visibilityRule: f.visibilityRule,
    position: f.position,
  })),
});
const formError = (message: string) => new BadRequestException(message);
@Injectable()
export class RegistrationsService {
  constructor(
    private readonly db: PrismaService,
    private readonly auth: AuthService,
    private readonly orgs: OrganizationService,
    private readonly audit: AuditService,
    private readonly emails: EmailService,
    private readonly config: ConfigService<Environment, true>,
    private readonly billing: BillingService,
  ) {}
  private checkSchema(input: SaveFormDto) {
    const issue = registrationSchemaIssue(input.fields);
    if (issue) throw formError(issue);
  }
  async getOrganizerForm(auth: AuthContext, org: string, eventId: string) {
    return this.orgs.withTenant(auth, org, 'events:read', async (tx) => {
      const event = await tx.event.findFirst({ where: { id: eventId, organizationId: org } });
      if (!event) throw new NotFoundException('Event not found');
      const form = await tx.registrationForm.findUnique({
        where: { eventId },
        include: formInclude,
      });
      return form ? formView(form) : { id: null, eventId, status: 'DRAFT', fields: [] };
    });
  }
  async saveForm(
    auth: AuthContext,
    org: string,
    eventId: string,
    input: SaveFormDto,
    context: AuditContext,
  ) {
    this.checkSchema(input);
    return this.orgs.withTenant(auth, org, 'events:write', async (tx) => {
      await tx.$queryRaw`SELECT "id" FROM "Event" WHERE "id" = ${eventId}::uuid AND "organizationId" = ${org}::uuid FOR UPDATE`;
      const event = await tx.event.findFirst({ where: { id: eventId, organizationId: org } });
      if (!event) throw new NotFoundException('Event not found');
      if (event.status === 'CANCELLED')
        throw new ConflictException('Cancelled events cannot be edited');
      const before = await tx.registrationForm.findUnique({
        where: { eventId },
        include: formInclude,
      });
      const form = await tx.registrationForm.upsert({
        where: { eventId },
        create: { eventId, status: 'DRAFT' },
        update: {},
      });
      const removed = await tx.formField.findMany({
        where: { registrationFormId: form.id, key: { notIn: input.fields.map((f) => f.key) } },
        select: { id: true, _count: { select: { answers: true } } },
      });
      if (removed.some((f) => f._count.answers > 0))
        throw formError('Fields with responses cannot be removed');
      await tx.formField.deleteMany({ where: { id: { in: removed.map((f) => f.id) } } });
      for (const [position, f] of input.fields.entries()) {
        const existing = await tx.formField.findUnique({
          where: { registrationFormId_key: { registrationFormId: form.id, key: f.key } },
          include: { _count: { select: { answers: true } } },
        });
        if (existing && existing.type !== f.type && existing._count.answers > 0)
          throw formError('The type of a field with responses cannot change');
        const data = {
          registrationFormId: form.id,
          key: f.key,
          type: f.type,
          label: f.label.trim(),
          helpText: f.helpText?.trim() ?? '',
          required: f.required,
          options: f.options?.map((option) => option.trim()) ?? Prisma.JsonNull,
          visibilityRule: f.visibilityRule
            ? { field: f.visibilityRule.field, equals: f.visibilityRule.equals }
            : Prisma.JsonNull,
          position,
        };
        await tx.formField.upsert({
          where: { registrationFormId_key: { registrationFormId: form.id, key: f.key } },
          create: data,
          update: data,
        });
      }
      const saved = await tx.registrationForm.findUniqueOrThrow({
        where: { id: form.id },
        include: formInclude,
      });
      const fieldSnapshot = (fields: typeof saved.fields) =>
        JSON.stringify(
          fields.map(
            ({ key, type, label, helpText, required, options, visibilityRule, position }) => ({
              key,
              type,
              label,
              helpText,
              required,
              options,
              visibilityRule,
              position,
            }),
          ),
        );
      if (fieldSnapshot(before?.fields ?? []) !== fieldSnapshot(saved.fields))
        await notifyPublishedEventChange(tx, eventId, auth.user.id);
      await this.audit.write(
        'REGISTRATION_FORM_SAVED',
        auth.user.id,
        context,
        { eventId },
        tx,
        org,
      );
      return formView(saved);
    });
  }
  async publishForm(auth: AuthContext, org: string, eventId: string, context: AuditContext) {
    return this.orgs.withTenant(auth, org, 'events:publish', async (tx) => {
      await tx.$queryRaw`SELECT "id" FROM "Event" WHERE "id" = ${eventId}::uuid AND "organizationId" = ${org}::uuid FOR UPDATE`;
      const event = await tx.event.findFirst({ where: { id: eventId, organizationId: org } });
      if (!event) throw new NotFoundException('Event not found');
      const form = await tx.registrationForm.findUnique({
        where: { eventId },
        include: formInclude,
      });
      if (!form) throw formError('Create a registration form first');
      const issue = registrationSchemaIssue(form.fields);
      if (issue) throw formError(issue);
      if (event.status === 'CANCELLED') throw formError('Cancelled events cannot be edited');
      await tx.registrationForm.update({ where: { id: form.id }, data: { status: 'PUBLISHED' } });
      await this.audit.write(
        'REGISTRATION_FORM_PUBLISHED',
        auth.user.id,
        context,
        { eventId },
        tx,
        org,
      );
      return formView({ ...form, status: 'PUBLISHED' });
    });
  }
  async publicForm(slug: string) {
    const event = await this.db.event.findFirst({
      where: {
        slug,
        ...approvedPublicationWhere,
        visibility: 'PUBLIC',
      },
      select: { id: true, registrationForm: { include: formInclude } },
    });
    if (!event?.registrationForm || event.registrationForm.status !== 'PUBLISHED')
      throw new NotFoundException('Registration is not available');
    return formView(event.registrationForm);
  }
  private validate(
    fields: Prisma.FormFieldGetPayload<Prisma.FormFieldDefaultArgs>[],
    answers: Record<string, unknown>,
  ) {
    const issue = registrationSchemaIssue(fields);
    if (issue) throw formError('The registration form needs an organizer update');
    const result = evaluateRegistrationAnswers(fields, answers);
    if (Object.keys(result.errors).length)
      throw formError('Complete all required fields with valid answers');
    return fields.flatMap((field) =>
      Object.prototype.hasOwnProperty.call(result.values, field.key)
        ? [{ formFieldId: field.id, value: result.values[field.key]! as Prisma.InputJsonValue }]
        : [],
    );
  }
  async submit(
    auth: AuthContext | null,
    slug: string,
    input: SubmitRegistrationDto,
    context: AuditContext,
  ) {
    const accountRegistration = input.registrationType !== 'GUEST';
    if (accountRegistration && !auth) throw formError('Sign in to register with a VENTRO account');
    const guestAccessToken = accountRegistration ? undefined : randomToken();
    return this.db
      .$transaction(async (tx) => {
        const current = accountRegistration
          ? await this.auth.requireSession(tx, auth!, true)
          : null;
        const attendeeEmail = current ? current.user.email : normalizeEmail(input.guestEmail ?? '');
        const attendeeName = current ? current.user.name : (input.guestName ?? '').trim();
        if (!attendeeEmail || !attendeeName) throw formError('Guest name and email are required');
        const locale = current
          ? current.user.locale === 'ar'
            ? 'ar'
            : 'en'
          : (input.locale ?? 'en');
        // Match the actor -> organization -> event ordering of organizer mutations.
        // A shared tenant lock also serializes archival without serializing separate events.
        await tx.$queryRaw`SELECT o."id" FROM "Organization" o JOIN "Event" e ON e."organizationId" = o."id" WHERE e."slug" = ${slug} FOR SHARE OF o`;
        await tx.$queryRaw`SELECT "id" FROM "Event" WHERE "slug" = ${slug} FOR UPDATE`;
        const event = await tx.event.findFirst({
          where: {
            slug,
            ...approvedPublicationWhere,
            visibility: 'PUBLIC',
          },
          include: { registrationForm: { include: formInclude } },
        });
        if (!event?.registrationForm || event.registrationForm.status !== 'PUBLISHED')
          throw new NotFoundException('Registration is not available');
        const now = new Date();
        if (event.endsAt && event.endsAt <= now) throw formError('This event has ended');
        if (event.registrationDeadline && event.registrationDeadline <= now)
          throw formError('Registration has closed');
        const existing = await tx.registration.findUnique({
          where: { eventId_attendeeEmail: { eventId: event.id, attendeeEmail } },
        });
        if (existing) throw new ConflictException('You are already registered for this event');
        await this.billing.assertRegistration(tx, event.organizationId, event.id);
        if (event.capacity !== null) {
          const count = await tx.registration.count({
            where: { eventId: event.id, status: 'CONFIRMED' },
          });
          if (count >= event.capacity)
            throw new ConflictException('This event has reached capacity');
        }
        const answers = this.validate(event.registrationForm.fields, input.answers);
        const registration = await tx.registration.create({
          data: {
            eventId: event.id,
            attendeeEmail,
            attendeeName,
            locale,
            ...(accountRegistration ? { userId: auth!.user.id } : {}),
            answers: { create: answers },
          },
        });
        const ticketSecret = randomBytes(32).toString('base64url');
        const ticketCredential = randomUUID();
        const ticket = await tx.ticket.create({
          data: {
            registrationId: registration.id,
            credential: ticketCredential,
            tokenHash: createHash('sha256').update(ticketSecret).digest('hex'),
            ...(guestAccessToken
              ? {
                  guestAccessHash: tokenHash(guestAccessToken),
                  guestAccessExpiresAt: new Date(Date.now() + 30 * 86400000),
                }
              : {}),
          },
        });
        if (guestAccessToken)
          await tx.ticket.update({
            where: { id: ticket.id },
            data: {
              guestAccessEncrypted: encryptPayload(
                this.config.get('AUTH_SECRET', { infer: true }),
                {
                  ticketId: ticket.id,
                  token: guestAccessToken,
                },
              ),
            },
          });
        const emailDelivery = await this.emails.enqueueRegistrationConfirmation(
          tx,
          registration.id,
        );
        if (accountRegistration) {
          const arabic = locale === 'ar';
          await tx.notification.upsert({
            where: { dedupeKey: 'registration-confirmed:' + registration.id },
            create: {
              userId: auth!.user.id,
              organizationId: event.organizationId,
              eventId: event.id,
              kind: 'REGISTRATION_CONFIRMED',
              title: arabic ? 'تم تأكيد تسجيلك' : 'Registration confirmed',
              body: arabic
                ? 'تذكرتك ورمز QR الخاص بها جاهزان في حسابك.'
                : 'Your ticket and check-in QR code are ready in your account.',
              actionUrl: '/' + (arabic ? 'ar' : 'en') + '/tickets',
              dedupeKey: 'registration-confirmed:' + registration.id,
            },
            update: {},
          });
        }
        await this.audit.write(
          accountRegistration ? 'EVENT_REGISTERED' : 'GUEST_EVENT_REGISTERED',
          auth?.user.id ?? null,
          context,
          { eventId: event.id, registrationId: registration.id },
          tx,
          event.organizationId,
        );
        return {
          id: registration.id,
          eventSlug: slug,
          status: registration.status,
          createdAt: registration.createdAt.toISOString(),
          ticketAvailable: true,
          emailNotificationQueued: Boolean(emailDelivery),
          confirmationToken: guestAccessToken,
          registrationType: accountRegistration ? 'ACCOUNT' : 'GUEST',
        };
      })
      .catch((error: unknown) => {
        if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002')
          throw new ConflictException('You are already registered for this event');
        throw error;
      });
  }
  async receipt(id: string, auth: AuthContext | null, token?: string) {
    const read = async (tx: Prisma.TransactionClient) => {
      const row = await tx.registration.findFirst({
        where: {
          id,
          ...(auth
            ? { userId: auth.user.id }
            : {
                userId: null,
                ticket: {
                  guestAccessHash: tokenHash(token ?? ''),
                  guestAccessExpiresAt: { gt: new Date() },
                  revokedAt: null,
                },
                status: 'CONFIRMED',
                event: { organization: { archivedAt: null } },
              }),
        },
        select: { id: true, status: true, userId: true, event: { select: { slug: true } } },
      });
      if (!row) throw new NotFoundException('Registration not found');
      return {
        id: row.id,
        status: row.status,
        registrationType: row.userId ? 'ACCOUNT' : 'GUEST',
        eventSlug: row.event.slug,
      };
    };
    return auth ? this.orgs.withVerifiedActor(auth, read) : read(this.db);
  }
  async mine(auth: AuthContext, page: number) {
    return this.orgs.withVerifiedActor(auth, async (tx) => {
      const where = { userId: auth.user.id };
      const rows = await tx.registration.findMany({
        where,
        include: {
          event: { select: { title: true, slug: true, startsAt: true, timezone: true } },
        },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        skip: (page - 1) * 25,
        take: 25,
      });
      const total = await tx.registration.count({ where });
      return {
        items: rows.map((r) => ({
          id: r.id,
          status: r.status,
          createdAt: r.createdAt.toISOString(),
          event: { ...r.event, startsAt: r.event.startsAt?.toISOString() ?? null },
        })),
        total,
        page,
        pageSize: 25,
      };
    });
  }
  async export(
    auth: AuthContext,
    org: string,
    eventId: string,
    query: RegistrationExportQuery,
    context: AuditContext,
  ) {
    return this.orgs.withTenant(auth, org, 'events:read', async (tx) => {
      if (
        !(await tx.event.findFirst({
          where: { id: eventId, organizationId: org },
          select: { id: true },
        }))
      )
        throw new NotFoundException('Event not found');
      // A bounded registration read replaces independent, shifting offset pages.
      const rows = await tx.registration.findMany({
        where: {
          eventId,
          ...(query.status ? { status: query.status as 'CONFIRMED' | 'CANCELLED' } : {}),
          ...(query.q
            ? {
                OR: [
                  { attendeeName: { contains: query.q, mode: 'insensitive' } },
                  { attendeeEmail: { contains: query.q, mode: 'insensitive' } },
                ],
              }
            : {}),
        },
        select: {
          attendeeName: true,
          attendeeEmail: true,
          status: true,
          createdAt: true,
          answers: {
            select: { value: true, formField: { select: { key: true } } },
            orderBy: { formFieldId: 'asc' },
          },
        },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        take: MAX_EXPORT_ROWS + 1,
      });
      if (rows.length > MAX_EXPORT_ROWS)
        throw new BadRequestException('Export is too large. Narrow the filters.');
      const keys = [
        ...new Set(rows.flatMap((row) => row.answers.map((answer) => answer.formField.key))),
      ].sort();
      const arabic = (query.locale ?? auth.user.locale) === 'ar';
      const csv = attendeeCsv([
        [
          ...(arabic
            ? ['الاسم', 'البريد', 'الحالة', 'تاريخ التسجيل']
            : ['Name', 'Email', 'Status', 'Registered at']),
          ...keys,
        ],
        ...rows.map((row) => [
          row.attendeeName,
          row.attendeeEmail,
          row.status,
          row.createdAt.toISOString(),
          ...keys.map(
            (key) => row.answers.find((answer) => answer.formField.key === key)?.value ?? '',
          ),
        ]),
      ]);
      await this.audit.write(
        'REGISTRATIONS_EXPORTED',
        auth.user.id,
        context,
        { eventId, count: rows.length },
        tx,
        org,
      );
      return csv;
    });
  }
  async organizerList(auth: AuthContext, org: string, eventId: string, q: RegistrationListQuery) {
    return this.orgs.withTenant(auth, org, 'events:read', async (tx) => {
      const event = await tx.event.findFirst({ where: { id: eventId, organizationId: org } });
      if (!event) throw new NotFoundException('Event not found');
      const where: Prisma.RegistrationWhereInput = {
        eventId,
        ...(q.status ? { status: q.status as 'CONFIRMED' | 'CANCELLED' } : {}),
        ...(q.q
          ? {
              OR: [
                { attendeeName: { contains: q.q, mode: 'insensitive' } },
                { attendeeEmail: { contains: q.q, mode: 'insensitive' } },
              ],
            }
          : {}),
      };
      const rows = await tx.registration.findMany({
        where,
        include: {
          answers: { include: { formField: { select: { key: true, label: true } } } },
        },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        skip: (q.page - 1) * 25,
        take: 25,
      });
      const total = await tx.registration.count({ where });
      return {
        items: rows.map((r) => ({
          id: r.id,
          status: r.status,
          createdAt: r.createdAt.toISOString(),
          name: r.attendeeName,
          email: r.attendeeEmail,
          answers: r.answers.map((a) => ({
            key: a.formField.key,
            label: a.formField.label,
            value: a.value,
          })),
        })),
        total,
        page: q.page,
        pageSize: 25,
      };
    });
  }
}

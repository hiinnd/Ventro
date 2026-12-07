import {
  Body,
  ConflictException,
  Controller,
  Get,
  NotFoundException,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import { ApiCookieAuth, ApiTags } from '@nestjs/swagger';
import { ConfigService } from '@nestjs/config';
import type { Environment } from '../config/environment';
import {
  AuthRate,
  AuthRateGuard,
  SessionGuard,
  VerifiedEmailGuard,
  authenticated,
  auditContext,
  type AuthRequest,
} from '../auth/auth.guards';
import { OrganizationOriginGuard } from './organization.guards';
import { OrganizationService } from './organization.service';
import { BillingService } from '../billing/billing.service';
import { AuditService } from '../auth/audit.service';
import { PageDto } from './organization.dto';
import { ReasonDto, ReportDto, SupportDto } from './platform.dto';

@ApiTags('Account support and subscriptions')
@ApiCookieAuth('ventro-session')
@Controller()
@AuthRate('org-read')
@UseGuards(OrganizationOriginGuard, AuthRateGuard, SessionGuard, VerifiedEmailGuard)
export class AccountSupportController {
  constructor(
    private readonly orgs: OrganizationService,
    private readonly billing: BillingService,
    private readonly audit: AuditService,
    private readonly config: ConfigService<Environment, true>,
  ) {}
  @Get('organizations/:id/billing') billingOverview(
    @Req() req: AuthRequest,
    @Param('id', new ParseUUIDPipe({ version: '4' })) id: string,
    @Query() q: PageDto,
  ) {
    return this.orgs.withTenant(authenticated(req), id, 'organization:write', (tx) =>
      this.billing.overview(tx, id, q.page),
    );
  }
  @Post('organizations/:id/billing/cancel') @AuthRate('org-write') cancel(
    @Req() req: AuthRequest,
    @Param('id', new ParseUUIDPipe({ version: '4' })) id: string,
    @Body() body: ReasonDto,
  ) {
    if (!this.config.get('MONETIZATION_ENABLED', { infer: true }))
      throw new ConflictException('Subscription changes are unavailable during the free launch');
    const auth = authenticated(req);
    return this.orgs.withTenant(auth, id, 'organization:write', async (tx) => {
      const subscription = await tx.organizationSubscription.findUnique({
        where: { organizationId: id },
      });
      if (
        !subscription ||
        subscription.plan === 'FREE' ||
        ['CANCELLED', 'EXPIRED', 'PAST_DUE'].includes(subscription.state)
      )
        return { message: 'No active manual grant to cancel' };
      const revision = subscription.revision + 1;
      await tx.organizationSubscription.update({
        where: { organizationId: id },
        data: { state: 'CANCELLED', revision },
      });
      await tx.subscriptionChange.create({
        data: {
          organizationId: id,
          actorId: auth.user.id,
          plan: subscription.plan,
          state: 'CANCELLED',
          endsAt: subscription.endsAt,
          revision,
          reason: body.reason,
        },
      });
      await this.audit.write(
        'ORGANIZATION_SUBSCRIPTION_CANCELLED',
        auth.user.id,
        auditContext(req),
        { revision, reason: body.reason },
        tx,
        id,
      );
      return { message: 'Manual grant ends at its recorded expiry' };
    });
  }
  @Get('support') support(@Req() req: AuthRequest, @Query() q: PageDto) {
    const auth = authenticated(req);
    return this.orgs.withVerifiedActor(auth, async (tx) => {
      const where = { userId: auth.user.id };
      const items = await tx.supportRequest.findMany({
        where,
        orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
        take: 25,
        skip: (q.page - 1) * 25,
      });
      const total = await tx.supportRequest.count({ where });
      return { items, total, page: q.page, pageSize: 25 };
    });
  }
  @Post('support') @AuthRate('org-write') createSupport(
    @Req() req: AuthRequest,
    @Body() body: SupportDto,
  ) {
    const auth = authenticated(req);
    return this.orgs.withVerifiedActor(auth, async (tx) => {
      // The verified actor lock makes duplicate prevention and open-request bounds atomic.
      const where = {
        userId: auth.user.id,
        state: { in: ['OPEN', 'IN_REVIEW'] as ('OPEN' | 'IN_REVIEW')[] },
      };
      const duplicate = await tx.supportRequest.findFirst({
        where: { ...where, subject: body.subject, message: body.message },
      });
      if (duplicate) return { id: duplicate.id };
      if ((await tx.supportRequest.count({ where })) >= 10)
        throw new ConflictException('Open support request limit reached');
      const row = await tx.supportRequest.create({ data: { userId: auth.user.id, ...body } });
      await this.audit.write(
        'SUPPORT_REQUEST_CREATED',
        auth.user.id,
        auditContext(req),
        { id: row.id },
        tx,
      );
      return { id: row.id };
    });
  }
  @Post('reports') @AuthRate('org-write') report(@Req() req: AuthRequest, @Body() body: ReportDto) {
    const auth = authenticated(req);
    return this.orgs.withVerifiedActor(auth, async (tx) => {
      const event = await tx.event.findFirst({
        where: {
          slug: body.eventSlug,
          status: 'PUBLISHED',
          organization: { archivedAt: null },
          OR: [
            { visibility: 'PUBLIC' },
            { registrations: { some: { userId: auth.user.id, status: 'CONFIRMED' } } },
            { organization: { members: { some: { userId: auth.user.id } } } },
          ],
        },
      });
      if (!event) throw new NotFoundException('Event unavailable');
      const existing = await tx.contentReport.findUnique({
        where: { userId_eventId: { userId: auth.user.id, eventId: event.id } },
      });
      if (existing) return { id: existing.id };
      if (
        (await tx.contentReport.count({
          where: { userId: auth.user.id, state: { in: ['OPEN', 'IN_REVIEW'] } },
        })) >= 20
      )
        throw new ConflictException('Open report limit reached');
      const row = await tx.contentReport.create({
        data: { userId: auth.user.id, eventId: event.id, reason: body.reason },
      });
      await this.audit.write(
        'CONTENT_REPORTED',
        auth.user.id,
        auditContext(req),
        { id: row.id, eventId: event.id },
        tx,
        event.organizationId,
      );
      return { id: row.id };
    });
  }
}

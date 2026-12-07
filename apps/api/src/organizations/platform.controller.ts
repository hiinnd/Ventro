import {
  Body,
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Patch,
  Query,
  Req,
  Res,
  UseGuards,
} from '@nestjs/common';
import { ApiCookieAuth, ApiTags } from '@nestjs/swagger';
import type { Response } from 'express';
import {
  AuthRate,
  AuthRateGuard,
  SessionGuard,
  VerifiedEmailGuard,
  authenticated,
  auditContext,
  type AuthRequest,
} from '../auth/auth.guards';
import { OrganizationOriginGuard, PlatformAdminGuard } from './organization.guards';
import {
  AccountStatusDto,
  ModerationDto,
  OrganizationStatusDto,
  PlatformQuery,
  ReportReviewDto,
  SubscriptionDto,
  SupportReviewDto,
} from './platform.dto';
import { PlatformService } from './platform.service';
import { ApprovalService } from './approval.service';
import { ApprovalDecisionDto } from './approval.dto';
const uuid = new ParseUUIDPipe({ version: '4' });
@ApiTags('Platform')
@ApiCookieAuth('ventro-session')
@Controller('platform')
@AuthRate('org-read')
@UseGuards(
  OrganizationOriginGuard,
  AuthRateGuard,
  SessionGuard,
  VerifiedEmailGuard,
  PlatformAdminGuard,
)
export class PlatformManagementController {
  constructor(
    private readonly platform: PlatformService,
    private readonly approvals: ApprovalService,
  ) {}
  @Patch('organizations/:id/approval') @AuthRate('org-write') reviewOrganization(
    @Req() req: AuthRequest,
    @Param('id', uuid) id: string,
    @Body() body: ApprovalDecisionDto,
  ) {
    return this.approvals.review(authenticated(req), 'ORGANIZATION', id, body, auditContext(req));
  }
  @Patch('events/:id/approval') @AuthRate('org-write') reviewEvent(
    @Req() req: AuthRequest,
    @Param('id', uuid) id: string,
    @Body() body: ApprovalDecisionDto,
  ) {
    return this.approvals.review(authenticated(req), 'EVENT', id, body, auditContext(req));
  }
  @Get('statistics') stats(@Req() req: AuthRequest) {
    return this.platform.stats(authenticated(req));
  }
  @Get('events/:id/cover') async cover(
    @Req() req: AuthRequest,
    @Param('id', uuid) id: string,
    @Res() res: Response,
  ) {
    const image = await this.platform.eventCover(authenticated(req), id);
    res.setHeader('Content-Type', 'image/png');
    res.setHeader('Cache-Control', 'private, no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.send(image);
  }
  @Get('events/:id/inspection') inspectEvent(
    @Req() req: AuthRequest,
    @Param('id', uuid) id: string,
  ) {
    return this.platform.inspectEvent(authenticated(req), id);
  }
  @Get('manage/:resource') list(
    @Req() req: AuthRequest,
    @Param('resource') resource: string,
    @Query() q: PlatformQuery,
  ) {
    return this.platform.list(authenticated(req), resource, q, auditContext(req));
  }
  @Get('subscriptions/:id') subscriptionOverview(
    @Req() req: AuthRequest,
    @Param('id', uuid) id: string,
    @Query() q: PlatformQuery,
  ) {
    return this.platform.subscriptionOverview(authenticated(req), id, q.page);
  }
  @Patch('users/:id/status') @AuthRate('org-write') account(
    @Req() req: AuthRequest,
    @Param('id', uuid) id: string,
    @Body() body: AccountStatusDto,
  ) {
    return this.platform.account(authenticated(req), id, body, auditContext(req));
  }
  @Patch('organizations/:id/status') @AuthRate('org-write') organization(
    @Req() req: AuthRequest,
    @Param('id', uuid) id: string,
    @Body() body: OrganizationStatusDto,
  ) {
    return this.platform.organization(authenticated(req), id, body, auditContext(req));
  }
  @Patch('events/:id/moderation') @AuthRate('org-write') event(
    @Req() req: AuthRequest,
    @Param('id', uuid) id: string,
    @Body() body: ModerationDto,
  ) {
    return this.platform.moderate(authenticated(req), id, body, auditContext(req));
  }
  @Patch('subscriptions/:id') @AuthRate('org-write') subscription(
    @Req() req: AuthRequest,
    @Param('id', uuid) id: string,
    @Body() body: SubscriptionDto,
  ) {
    return this.platform.subscription(authenticated(req), id, body, auditContext(req));
  }
  @Patch('support/:id') @AuthRate('org-write') support(
    @Req() req: AuthRequest,
    @Param('id', uuid) id: string,
    @Body() body: SupportReviewDto,
  ) {
    return this.platform.review(authenticated(req), 'support', id, body, auditContext(req));
  }
  @Patch('reports/:id') @AuthRate('org-write') report(
    @Req() req: AuthRequest,
    @Param('id', uuid) id: string,
    @Body() body: ReportReviewDto,
  ) {
    return this.platform.review(authenticated(req), 'reports', id, body, auditContext(req));
  }
}

import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Post,
  Req,
  UseGuards,
  Query,
  NotFoundException,
} from '@nestjs/common';
import { ApiCookieAuth, ApiTags } from '@nestjs/swagger';
import {
  AuthRate,
  AuthRateGuard,
  SessionGuard,
  VerifiedEmailGuard,
  authenticated,
  auditContext,
  type AuthRequest,
} from '../auth/auth.guards';
import { OrganizationOriginGuard } from '../organizations/organization.guards';
import { CreatePollDto, QuestionDto, VotePollDto, EngagementViewQuery } from './engagement.dto';
import { EngagementService } from './engagement.service';
import { EngagementGateway } from './engagement.gateway';
const uuid = new ParseUUIDPipe({ version: '4' });
@ApiTags('Engagement')
@ApiCookieAuth('ventro-session')
@Controller('engagement')
@UseGuards(OrganizationOriginGuard, AuthRateGuard, SessionGuard, VerifiedEmailGuard)
export class EngagementController {
  constructor(
    private readonly engagement: EngagementService,
    private readonly gateway: EngagementGateway,
  ) {}
  @Get('organizations/:organizationId/events') eventOptions(
    @Req() r: AuthRequest,
    @Param('organizationId', uuid) organizationId: string,
  ) {
    return this.engagement.eventOptions(authenticated(r), organizationId);
  }
  @Get('rooms/:slug') details(
    @Req() r: AuthRequest,
    @Param('slug') slug: string,
    @Query() query: EngagementViewQuery,
  ) {
    if (!/^[a-z0-9-]{1,120}$/.test(slug)) throw new NotFoundException('Event room is unavailable');
    return this.engagement.details(authenticated(r), slug, query.view ?? 'participant');
  }
  @Get('events/:eventId/state') state(
    @Req() r: AuthRequest,
    @Param('eventId', uuid) eventId: string,
    @Query() query: EngagementViewQuery,
  ) {
    return this.engagement.state(authenticated(r), eventId, query.view ?? 'participant');
  }
  @Get('events/:eventId/room') room(
    @Req() r: AuthRequest,
    @Param('eventId', uuid) eventId: string,
  ) {
    return this.engagement.room(authenticated(r), eventId);
  }
  @Get('events/:eventId/polls') polls(
    @Req() r: AuthRequest,
    @Param('eventId', uuid) eventId: string,
  ) {
    return this.engagement.listPolls(authenticated(r), eventId);
  }
  @Get('events/:eventId/live-polls') livePolls(
    @Req() r: AuthRequest,
    @Param('eventId', uuid) eventId: string,
  ) {
    return this.engagement.livePolls(authenticated(r), eventId);
  }
  @Post('events/:eventId/polls') @AuthRate('org-write') async create(
    @Req() r: AuthRequest,
    @Param('eventId', uuid) eventId: string,
    @Body() body: CreatePollDto,
  ) {
    const poll = await this.engagement.createPoll(
      authenticated(r),
      eventId,
      body.question,
      body.options,
      body.multiple,
      auditContext(r),
    );
    this.gateway.emitPoll(eventId, poll);
    return poll;
  }
  @Post('polls/:pollId/launch') @HttpCode(200) @AuthRate('org-write') async launch(
    @Req() r: AuthRequest,
    @Param('pollId', uuid) pollId: string,
  ) {
    const poll = await this.engagement.transition(
      authenticated(r),
      pollId,
      'launch',
      auditContext(r),
    );
    this.gateway.emitPoll(poll.eventId, poll);
    return poll;
  }
  @Post('polls/:pollId/close') @HttpCode(200) @AuthRate('org-write') async close(
    @Req() r: AuthRequest,
    @Param('pollId', uuid) pollId: string,
  ) {
    const poll = await this.engagement.transition(
      authenticated(r),
      pollId,
      'close',
      auditContext(r),
    );
    this.gateway.emitPoll(poll.eventId, poll);
    return poll;
  }
  @Post('polls/:pollId/vote') @HttpCode(200) @AuthRate('profile') async vote(
    @Req() r: AuthRequest,
    @Param('pollId', uuid) pollId: string,
    @Body() body: VotePollDto,
  ) {
    const result = await this.engagement.vote(authenticated(r), pollId, body.optionIds);
    this.gateway.emitResults(result.eventId, result);
    return result;
  }
  @Get('events/:eventId/questions') questions(
    @Req() r: AuthRequest,
    @Param('eventId', uuid) eventId: string,
  ) {
    return this.engagement.questions(authenticated(r), eventId);
  }
  @Post('events/:eventId/questions') @HttpCode(201) @AuthRate('profile') async ask(
    @Req() r: AuthRequest,
    @Param('eventId', uuid) eventId: string,
    @Body() body: QuestionDto,
  ) {
    const question = await this.engagement.ask(
      authenticated(r),
      eventId,
      body.content,
      auditContext(r),
    );
    this.gateway.emitQuestion(eventId, question.id);
    return question;
  }
  @Post('questions/:questionId/upvote') @HttpCode(200) @AuthRate('profile') async upvote(
    @Req() r: AuthRequest,
    @Param('questionId', uuid) id: string,
  ) {
    const result = await this.engagement.upvote(authenticated(r), id);
    this.gateway.emitQuestion(result.eventId, id);
    return result.questions;
  }
  @Post('questions/:questionId/approve') @HttpCode(200) @AuthRate('org-write') async approve(
    @Req() r: AuthRequest,
    @Param('questionId', uuid) id: string,
  ) {
    const question = await this.engagement.moderate(
      authenticated(r),
      id,
      'approve',
      auditContext(r),
    );
    this.gateway.emitQuestion(question.eventId, id);
    return question;
  }
  @Post('questions/:questionId/answer') @HttpCode(200) @AuthRate('org-write') async answer(
    @Req() r: AuthRequest,
    @Param('questionId', uuid) id: string,
  ) {
    const question = await this.engagement.moderate(
      authenticated(r),
      id,
      'answer',
      auditContext(r),
    );
    this.gateway.emitQuestion(question.eventId, id);
    return question;
  }
  @Post('questions/:questionId/hide') @HttpCode(200) @AuthRate('org-write') async hide(
    @Req() r: AuthRequest,
    @Param('questionId', uuid) id: string,
  ) {
    const question = await this.engagement.moderate(authenticated(r), id, 'hide', auditContext(r));
    this.gateway.emitQuestion(question.eventId, id);
    return question;
  }
}

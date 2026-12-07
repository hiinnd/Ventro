import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type { AuthContext } from '../auth/auth.service';
import { AuditService, type AuditContext } from '../auth/audit.service';
import type { Prisma } from '../generated/prisma/client';
import { OrganizationService } from '../organizations/organization.service';
import {
  approvedPublicationWhere,
  organizationPublicationWhere,
} from '../organizations/approval.policy';
import {
  hasOrganizationPermission,
  type OrganizationPermission,
  type EngagementView,
  type EngagementState,
} from '@ventro/types';

const pollInclude = (userId: string) =>
  ({
    options: {
      orderBy: { position: 'asc' as const },
      include: { _count: { select: { votes: true } } },
    },
    votes: { where: { userId }, select: { optionId: true } },
  }) satisfies Prisma.PollInclude;
const questionInclude = (userId: string) =>
  ({
    _count: { select: { votes: true } },
    votes: { where: { userId }, select: { id: true } },
  }) satisfies Prisma.QuestionInclude;

@Injectable()
export class EngagementService {
  constructor(
    private readonly audit: AuditService,
    private readonly orgs: OrganizationService,
  ) {}
  private async organizer(
    auth: AuthContext,
    eventId: string,
    tx: Prisma.TransactionClient,
    permission: OrganizationPermission = 'events:read',
    exclusive = permission === 'events:write',
  ) {
    if (exclusive)
      await tx.$queryRaw`SELECT o."id" FROM "Organization" o JOIN "Event" e ON e."organizationId" = o."id" WHERE e."id" = ${eventId}::uuid FOR UPDATE OF o`;
    else
      await tx.$queryRaw`SELECT o."id" FROM "Organization" o JOIN "Event" e ON e."organizationId" = o."id" WHERE e."id" = ${eventId}::uuid FOR SHARE OF o`;
    const event = await tx.event.findFirst({
      where: { id: eventId, organization: organizationPublicationWhere },
      select: { id: true, organizationId: true, title: true, slug: true, status: true },
    });
    if (!event) throw new NotFoundException('Event not found');
    const member = await tx.organizationMember.findUnique({
      where: {
        organizationId_userId: { organizationId: event.organizationId, userId: auth.user.id },
      },
    });
    if (!member || !hasOrganizationPermission(member.role, permission))
      throw new NotFoundException('Event not found');
    return event;
  }
  private async roomAccess(auth: AuthContext, eventId: string, tx: Prisma.TransactionClient) {
    await tx.$queryRaw`SELECT o."id" FROM "Organization" o JOIN "Event" e ON e."organizationId" = o."id" WHERE e."id" = ${eventId}::uuid FOR SHARE OF o`;
    const event = await tx.event.findFirst({
      where: { id: eventId, ...approvedPublicationWhere },
      select: { id: true, organizationId: true, title: true, slug: true, status: true },
    });
    if (!event) throw new NotFoundException('Event room is unavailable');
    const member = await tx.organizationMember.findUnique({
      where: {
        organizationId_userId: { organizationId: event.organizationId, userId: auth.user.id },
      },
      select: { role: true },
    });
    const registration = await tx.registration.count({
      where: { eventId, userId: auth.user.id, status: 'CONFIRMED', ticket: { revokedAt: null } },
    });
    const staff = member && ['OWNER', 'EVENT_MANAGER', 'CHECK_IN_STAFF'].includes(member.role);
    if (!staff && !registration) throw new NotFoundException('Event room is unavailable');
    return event;
  }
  room(auth: AuthContext, eventId: string) {
    return this.orgs.withVerifiedActor(auth, (tx) => this.roomAccess(auth, eventId, tx));
  }
  eventOptions(auth: AuthContext, organizationId: string) {
    return this.orgs.withTenant(auth, organizationId, 'events:read', async (tx) => ({
      items: await tx.event.findMany({
        where: { organizationId },
        select: { id: true, title: true, status: true },
        orderBy: [{ updatedAt: 'desc' }, { id: 'desc' }],
      }),
    }));
  }
  private viewAccess(
    auth: AuthContext,
    eventId: string,
    tx: Prisma.TransactionClient,
    view: EngagementView,
  ) {
    return view === 'participant'
      ? this.roomAccess(auth, eventId, tx)
      : this.organizer(
          auth,
          eventId,
          tx,
          view === 'organizer' ? 'events:write' : 'events:read',
          false,
        );
  }
  details(auth: AuthContext, slug: string, view: EngagementView) {
    return this.orgs.withVerifiedActor(auth, async (tx) => {
      const event = await tx.event.findUnique({ where: { slug }, select: { id: true } });
      if (!event) throw new NotFoundException('Event room is unavailable');
      const allowed = await this.viewAccess(auth, event.id, tx, view);
      return { id: allowed.id, title: allowed.title, slug: allowed.slug };
    });
  }
  state(
    auth: AuthContext,
    eventId: string,
    view: EngagementView,
    change?: { kind: 'poll' | 'question'; id: string },
  ) {
    return this.orgs.withVerifiedActor(auth, async (tx): Promise<EngagementState> => {
      await this.viewAccess(auth, eventId, tx, view);
      const state: EngagementState = {
        eventId,
        view,
        complete: !change,
        polls: [],
        closedPolls: [],
        questions: [],
        hiddenQuestions: [],
      };
      if (!change || change.kind === 'poll') {
        const polls = await tx.poll.findMany({
          where: {
            eventId,
            ...(change ? { id: change.id } : {}),
            ...(view === 'participant' ? { status: 'LIVE' } : {}),
          },
          include: pollInclude(auth.user.id),
          orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        });
        state.polls = polls.map((poll) => this.viewPoll(poll));
        if (view === 'participant')
          state.closedPolls = await tx.poll.findMany({
            where: { eventId, status: 'CLOSED', ...(change ? { id: change.id } : {}) },
            select: { id: true, revision: true },
          });
      }
      if (!change || change.kind === 'question') {
        const questions = await tx.question.findMany({
          where: {
            eventId,
            ...(change ? { id: change.id } : {}),
            ...(view !== 'organizer' ? { moderatedAt: null } : {}),
          },
          include: questionInclude(auth.user.id),
          orderBy: [{ votes: { _count: 'desc' } }, { createdAt: 'asc' }, { id: 'asc' }],
        });
        state.questions = questions.map((question) => this.viewQuestion(question));
        if (view !== 'organizer')
          state.hiddenQuestions = await tx.question.findMany({
            where: { eventId, moderatedAt: { not: null }, ...(change ? { id: change.id } : {}) },
            select: { id: true, revision: true },
          });
      }
      return state;
    });
  }
  private viewPoll(poll: {
    id: string;
    eventId: string;
    question: string;
    multiple: boolean;
    status: 'DRAFT' | 'LIVE' | 'CLOSED';
    revision: number;
    createdAt: Date;
    votes?: { optionId: string }[];
    options: { id: string; label: string; _count: { votes: number } }[];
  }) {
    return {
      id: poll.id,
      eventId: poll.eventId,
      question: poll.question,
      multiple: poll.multiple,
      status: poll.status,
      revision: poll.revision,
      createdAt: poll.createdAt.toISOString(),
      votedOptionIds: poll.votes?.map((vote) => vote.optionId) ?? [],
      options: poll.options.map((option) => ({
        id: option.id,
        label: option.label,
        votes: option._count.votes,
      })),
    };
  }
  async createPoll(
    auth: AuthContext,
    eventId: string,
    question: string,
    options: string[],
    multiple: boolean,
    context: AuditContext,
  ) {
    return this.orgs.withVerifiedActor(auth, async (tx) => {
      const event = await this.organizer(auth, eventId, tx, 'events:write');
      if (event.status === 'CANCELLED') throw new ConflictException('Event has been cancelled');
      const cleaned = options.map((option) => option.trim()).filter(Boolean);
      if (
        !question.trim() ||
        question.trim().length > 500 ||
        options.some((option) => !option.trim() || option.length > 200) ||
        cleaned.length < 2 ||
        cleaned.length > 20 ||
        new Set(cleaned.map((option) => option.toLowerCase())).size !== cleaned.length
      )
        throw new BadRequestException('A poll needs two to twenty unique options');
      const poll = await tx.poll.create({
        data: {
          eventId,
          createdById: auth.user.id,
          question: question.trim(),
          multiple,
          options: { create: cleaned.map((label, position) => ({ label, position })) },
        },
        include: pollInclude(auth.user.id),
      });
      await this.audit.write(
        'POLL_CREATED',
        auth.user.id,
        context,
        { pollId: poll.id, eventId },
        tx,
        event.organizationId,
      );
      return this.viewPoll(poll);
    });
  }
  async transition(
    auth: AuthContext,
    pollId: string,
    action: 'launch' | 'close',
    context: AuditContext,
  ) {
    return this.orgs.withVerifiedActor(auth, async (tx) => {
      let poll = await tx.poll.findUnique({
        where: { id: pollId },
        select: { eventId: true, status: true },
      });
      if (!poll) throw new NotFoundException('Poll not found');
      const event = await this.organizer(auth, poll.eventId, tx, 'events:write');
      if (
        action === 'launch' &&
        !(await tx.event.count({ where: { id: event.id, ...approvedPublicationWhere } }))
      )
        throw new ConflictException('Publish the event before launching a poll');
      poll = await tx.poll.findUniqueOrThrow({
        where: { id: pollId },
        select: { eventId: true, status: true },
      });
      if (
        (action === 'launch' && poll.status !== 'DRAFT') ||
        (action === 'close' && poll.status !== 'LIVE')
      )
        throw new ConflictException('Poll cannot change state');
      const updated = await tx.poll.update({
        where: { id: pollId },
        data: {
          revision: { increment: 1 },
          ...(action === 'launch'
            ? { status: 'LIVE', launchedAt: new Date() }
            : { status: 'CLOSED', closedAt: new Date() }),
        },
        include: pollInclude(auth.user.id),
      });
      await this.audit.write(
        'POLL_' + action.toUpperCase(),
        auth.user.id,
        context,
        { pollId, eventId: poll.eventId },
        tx,
        event.organizationId,
      );
      return this.viewPoll(updated);
    });
  }
  async listPolls(auth: AuthContext, eventId: string) {
    return this.orgs.withVerifiedActor(auth, async (tx) => {
      await this.organizer(auth, eventId, tx);
      const polls = await tx.poll.findMany({
        where: { eventId },
        include: pollInclude(auth.user.id),
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      });
      return { items: polls.map((poll) => this.viewPoll(poll)) };
    });
  }
  async livePolls(auth: AuthContext, eventId: string) {
    return this.orgs.withVerifiedActor(auth, async (tx) => {
      await this.roomAccess(auth, eventId, tx);
      const polls = await tx.poll.findMany({
        where: { eventId, status: 'LIVE' },
        include: pollInclude(auth.user.id),
        orderBy: [{ launchedAt: 'desc' }, { id: 'desc' }],
      });
      return { items: polls.map((poll) => this.viewPoll(poll)) };
    });
  }
  async vote(auth: AuthContext, pollId: string, optionIds: string[], expectedEventId?: string) {
    return this.orgs.withVerifiedActor(auth, async (tx) => {
      const poll = await tx.poll.findUnique({
        where: { id: pollId },
        include: { options: true },
      });
      if (!poll || poll.status !== 'LIVE' || (expectedEventId && poll.eventId !== expectedEventId))
        throw new ConflictException('Poll is closed');
      await this.roomAccess(auth, poll.eventId, tx);
      const ids = [...new Set(optionIds)];
      if (
        !ids.length ||
        ids.length !== optionIds.length ||
        ids.length > 20 ||
        (!poll.multiple && ids.length !== 1) ||
        ids.some((id) => !poll.options.some((option) => option.id === id))
      )
        throw new BadRequestException('Invalid poll choices');
      {
        await tx.$queryRaw`SELECT "id" FROM "Poll" WHERE "id" = ${pollId}::uuid FOR UPDATE`;
        const fresh = await tx.poll.findUniqueOrThrow({
          where: { id: pollId },
          select: { status: true },
        });
        if (fresh.status !== 'LIVE') throw new ConflictException('Poll is closed');
        if (await tx.pollVote.count({ where: { pollId, userId: auth.user.id } }))
          throw new ConflictException('You have already voted');
        await tx.pollVote.createMany({
          data: ids.map((optionId) => ({ pollId, optionId, userId: auth.user.id })),
        });
        await tx.poll.update({ where: { id: pollId }, data: { revision: { increment: 1 } } });
      }
      return this.results(pollId, tx, auth.user.id);
    });
  }
  private async results(pollId: string, tx: Prisma.TransactionClient, userId: string) {
    const poll = await tx.poll.findUnique({
      where: { id: pollId },
      include: pollInclude(userId),
    });
    if (!poll) throw new NotFoundException('Poll not found');
    return this.viewPoll(poll);
  }
  async ask(auth: AuthContext, eventId: string, content: string, context: AuditContext) {
    return this.orgs.withVerifiedActor(auth, async (tx) => {
      const event = await this.roomAccess(auth, eventId, tx);
      if (!content.trim() || content.trim().length > 1000)
        throw new BadRequestException('Question must contain up to 1000 characters');
      const question = await tx.question.create({
        data: { eventId, userId: auth.user.id, content: content.trim() },
      });
      await this.audit.write(
        'QUESTION_SUBMITTED',
        auth.user.id,
        context,
        { questionId: question.id, eventId },
        tx,
        event.organizationId,
      );
      return { ...question, hidden: false, votes: 0, hasVoted: false, answeredAt: null };
    });
  }
  async upvote(auth: AuthContext, questionId: string, expectedEventId?: string) {
    return this.orgs.withVerifiedActor(auth, async (tx) => {
      const question = await tx.question.findUnique({ where: { id: questionId } });
      if (!question) throw new NotFoundException('Question not found');
      await this.roomAccess(auth, question.eventId, tx);
      if (expectedEventId && question.eventId !== expectedEventId)
        throw new NotFoundException('Question not found');
      await tx.$queryRaw`SELECT "id" FROM "Question" WHERE "id" = ${questionId}::uuid FOR UPDATE`;
      const fresh = await tx.question.findUniqueOrThrow({ where: { id: questionId } });
      if (fresh.moderatedAt) throw new NotFoundException('Question not found');
      try {
        await tx.questionVote.create({ data: { questionId, userId: auth.user.id } });
      } catch (error) {
        if ((error as { code?: string }).code === 'P2002')
          throw new ConflictException('You have already voted');
        throw error;
      }
      await tx.question.update({ where: { id: questionId }, data: { revision: { increment: 1 } } });
      return {
        eventId: question.eventId,
        questions: await this.questionRows(question.eventId, tx, auth.user.id),
      };
    });
  }
  async moderate(
    auth: AuthContext,
    questionId: string,
    action: 'approve' | 'answer' | 'hide',
    context: AuditContext,
  ) {
    return this.orgs.withVerifiedActor(auth, async (tx) => {
      const question = await tx.question.findUnique({ where: { id: questionId } });
      if (!question) throw new NotFoundException('Question not found');
      const event = await this.organizer(auth, question.eventId, tx, 'events:write');
      const current = await tx.question.findUniqueOrThrow({ where: { id: questionId } });
      const updated = await tx.question.update({
        where: { id: questionId },
        data: {
          revision: { increment: 1 },
          ...(action === 'approve'
            ? { moderatedAt: null }
            : action === 'hide'
              ? { moderatedAt: new Date() }
              : { answeredAt: current.answeredAt ?? new Date() }),
        },
        include: questionInclude(auth.user.id),
      });
      await this.audit.write(
        action === 'approve'
          ? 'QUESTION_APPROVED'
          : action === 'hide'
            ? 'QUESTION_HIDDEN'
            : 'QUESTION_ANSWERED',
        auth.user.id,
        context,
        { questionId, eventId: event.id },
        tx,
        event.organizationId,
      );
      return { ...updated, ...this.viewQuestion(updated) };
    });
  }
  async questionEvent(auth: AuthContext, questionId: string) {
    return this.orgs.withVerifiedActor(auth, async (tx) => {
      const question = await tx.question.findUnique({
        where: { id: questionId },
        select: { eventId: true },
      });
      if (!question) throw new NotFoundException('Question not found');
      await this.roomAccess(auth, question.eventId, tx);
      return question.eventId;
    });
  }
  private viewQuestion(question: {
    id: string;
    eventId: string;
    content: string;
    revision: number;
    moderatedAt: Date | null;
    createdAt: Date;
    answeredAt: Date | null;
    _count: { votes: number };
    votes: { id: string }[];
  }) {
    return {
      id: question.id,
      eventId: question.eventId,
      content: question.content,
      revision: question.revision,
      hidden: Boolean(question.moderatedAt),
      createdAt: question.createdAt.toISOString(),
      answeredAt: question.answeredAt?.toISOString() ?? null,
      votes: question._count.votes,
      hasVoted: question.votes.length > 0,
    };
  }
  private async questionRows(eventId: string, tx: Prisma.TransactionClient, userId: string) {
    const rows = await tx.question.findMany({
      where: { eventId, moderatedAt: null },
      include: questionInclude(userId),
      orderBy: [{ votes: { _count: 'desc' } }, { createdAt: 'asc' }, { id: 'asc' }],
    });
    return rows.map((question) => this.viewQuestion(question));
  }
  questions(auth: AuthContext, eventId: string) {
    return this.orgs.withVerifiedActor(auth, async (tx) => {
      await this.roomAccess(auth, eventId, tx);
      return this.questionRows(eventId, tx, auth.user.id);
    });
  }
}

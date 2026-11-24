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
import { hasOrganizationPermission, type OrganizationPermission } from '@ventro/types';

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
  ) {
    await tx.$queryRaw`SELECT o."id" FROM "Organization" o JOIN "Event" e ON e."organizationId" = o."id" WHERE e."id" = ${eventId}::uuid FOR UPDATE OF o`;
    const event = await tx.event.findFirst({
      where: { id: eventId, organization: { archivedAt: null } },
      select: { id: true, organizationId: true },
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
    await tx.$queryRaw`SELECT o."id" FROM "Organization" o JOIN "Event" e ON e."organizationId" = o."id" WHERE e."id" = ${eventId}::uuid FOR UPDATE OF o`;
    const event = await tx.event.findFirst({
      where: { id: eventId, status: 'PUBLISHED', organization: { archivedAt: null } },
      select: { id: true, organizationId: true },
    });
    if (!event) throw new NotFoundException('Event room is unavailable');
    const [member, registration] = await Promise.all([
      tx.organizationMember.count({
        where: { organizationId: event.organizationId, userId: auth.user.id },
      }),
      tx.registration.count({ where: { eventId, userId: auth.user.id, status: 'CONFIRMED' } }),
    ]);
    if (!member && !registration) throw new NotFoundException('Event room is unavailable');
    return event;
  }
  room(auth: AuthContext, eventId: string) {
    return this.orgs.withVerifiedActor(auth, (tx) => this.roomAccess(auth, eventId, tx));
  }
  private viewPoll(poll: {
    id: string;
    eventId: string;
    question: string;
    multiple: boolean;
    status: string;
    options: { id: string; label: string; _count: { votes: number } }[];
  }) {
    return {
      id: poll.id,
      eventId: poll.eventId,
      question: poll.question,
      multiple: poll.multiple,
      status: poll.status,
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
      const cleaned = options.map((option) => option.trim()).filter(Boolean);
      if (
        !question.trim() ||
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
        include: {
          options: {
            orderBy: { position: 'asc' },
            include: { _count: { select: { votes: true } } },
          },
        },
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
        data:
          action === 'launch'
            ? { status: 'LIVE', launchedAt: new Date() }
            : { status: 'CLOSED', closedAt: new Date() },
        include: {
          options: {
            orderBy: { position: 'asc' },
            include: { _count: { select: { votes: true } } },
          },
        },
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
        include: {
          options: {
            orderBy: { position: 'asc' },
            include: { _count: { select: { votes: true } } },
          },
        },
        orderBy: { createdAt: 'desc' },
      });
      return { items: polls.map((poll) => this.viewPoll(poll)) };
    });
  }
  async livePolls(auth: AuthContext, eventId: string) {
    return this.orgs.withVerifiedActor(auth, async (tx) => {
      await this.roomAccess(auth, eventId, tx);
      const polls = await tx.poll.findMany({
        where: { eventId, status: 'LIVE' },
        include: {
          options: {
            orderBy: { position: 'asc' },
            include: { _count: { select: { votes: true } } },
          },
        },
        orderBy: { launchedAt: 'desc' },
      });
      return { items: polls.map((poll) => this.viewPoll(poll)) };
    });
  }
  async vote(auth: AuthContext, pollId: string, optionIds: string[]) {
    return this.orgs.withVerifiedActor(auth, async (tx) => {
      const poll = await tx.poll.findUnique({
        where: { id: pollId },
        include: { options: true },
      });
      if (!poll || poll.status !== 'LIVE') throw new ConflictException('Poll is closed');
      await this.roomAccess(auth, poll.eventId, tx);
      const ids = [...new Set(optionIds)];
      if (
        !ids.length ||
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
      }
      return this.results(pollId, tx);
    });
  }
  private async results(pollId: string, tx: Prisma.TransactionClient) {
    const poll = await tx.poll.findUnique({
      where: { id: pollId },
      include: {
        options: { orderBy: { position: 'asc' }, include: { _count: { select: { votes: true } } } },
      },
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
      return question;
    });
  }
  async upvote(auth: AuthContext, questionId: string) {
    return this.orgs.withVerifiedActor(auth, async (tx) => {
      const question = await tx.question.findUnique({ where: { id: questionId } });
      if (!question) throw new NotFoundException('Question not found');
      await this.roomAccess(auth, question.eventId, tx);
      try {
        await tx.questionVote.create({ data: { questionId, userId: auth.user.id } });
      } catch (error) {
        if ((error as { code?: string }).code === 'P2002')
          throw new ConflictException('You have already voted');
        throw error;
      }
      return this.questionRows(question.eventId, tx);
    });
  }
  async moderate(
    auth: AuthContext,
    questionId: string,
    action: 'approve' | 'answer',
    context: AuditContext,
  ) {
    return this.orgs.withVerifiedActor(auth, async (tx) => {
      const question = await tx.question.findUnique({ where: { id: questionId } });
      if (!question) throw new NotFoundException('Question not found');
      const event = await this.organizer(auth, question.eventId, tx, 'events:write');
      const updated = await tx.question.update({
        where: { id: questionId },
        data: action === 'approve' ? { moderatedAt: null } : { answeredAt: new Date() },
      });
      await this.audit.write(
        action === 'approve' ? 'QUESTION_APPROVED' : 'QUESTION_ANSWERED',
        auth.user.id,
        context,
        { questionId, eventId: event.id },
        tx,
        event.organizationId,
      );
      return updated;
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
  private async questionRows(eventId: string, tx: Prisma.TransactionClient) {
    const rows = await tx.question.findMany({
      where: { eventId, moderatedAt: null },
      include: { _count: { select: { votes: true } } },
      orderBy: [{ votes: { _count: 'desc' } }, { createdAt: 'asc' }],
    });
    return rows.map((x) => ({
      id: x.id,
      content: x.content,
      answeredAt: x.answeredAt?.toISOString() ?? null,
      votes: x._count.votes,
    }));
  }
  questions(auth: AuthContext, eventId: string) {
    return this.orgs.withVerifiedActor(auth, async (tx) => {
      await this.roomAccess(auth, eventId, tx);
      return this.questionRows(eventId, tx);
    });
  }
}

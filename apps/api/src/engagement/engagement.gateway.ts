import {
  WebSocketGateway,
  SubscribeMessage,
  WebSocketServer,
  ConnectedSocket,
  MessageBody,
} from '@nestjs/websockets';
import {
  ForbiddenException,
  HttpException,
  Injectable,
  type OnModuleDestroy,
  type OnModuleInit,
} from '@nestjs/common';
import type { Namespace, Socket } from 'socket.io';
import type Redis from 'ioredis';
import { z } from 'zod';
import { randomUUID } from 'node:crypto';
import { PinoLogger } from 'nestjs-pino';
import { AuthCookieService } from '../auth/auth.guards';
import { AuthService, type AuthContext } from '../auth/auth.service';
import { privateIdentifier } from '../auth/crypto';
import { ConfigService } from '@nestjs/config';
import type { Environment } from '../config/environment';
import { RedisService } from '../redis/redis.service';
import { engagementViewSchema, type EngagementState, type EngagementView } from '@ventro/types';
import { EngagementService } from './engagement.service';

const noticeSchema = z
  .object({
    source: z.uuid(),
    eventId: z.uuid(),
    kind: z.enum(['poll', 'results', 'question', 'state']),
    id: z.uuid(),
  })
  .strict();
type Notice = z.infer<typeof noticeSchema>;
type Membership = { eventId: string; view: EngagementView; protocol: number; epoch: number };
type Pending = {
  member: Membership;
  full: boolean;
  changes: Map<string, Notice>;
  task?: Promise<void>;
};

@Injectable()
@WebSocketGateway({
  namespace: '/engagement',
  cors: { origin: true, credentials: true },
  maxHttpBufferSize: 16384,
})
export class EngagementGateway implements OnModuleInit, OnModuleDestroy {
  @WebSocketServer() server!: Namespace;
  private readonly instance = randomUUID();
  private subscriber?: Redis;
  private stopping = false;
  private readonly pending = new Map<Socket, Pending>();
  constructor(
    private readonly auth: AuthService,
    private readonly cookies: AuthCookieService,
    private readonly engagement: EngagementService,
    private readonly config: ConfigService<Environment, true>,
    private readonly redis: RedisService,
    private readonly logger: PinoLogger,
  ) {}
  private channel() {
    return (
      this.config.get('AUTH_RATE_NAMESPACE', { infer: true }) +
      ':engagement:' +
      (new URL(this.config.get('REDIS_URL', { infer: true })).pathname || '/0')
    );
  }
  private async context(client: Socket): Promise<AuthContext> {
    let origin = client.handshake.headers.origin;
    // Same-origin polling GETs may omit Origin. A validated browser Referer is
    // accepted only when Origin is absent, never as a replacement for a bad Origin.
    if (origin === undefined && typeof client.handshake.headers.referer === 'string') {
      try {
        origin = new URL(client.handshake.headers.referer).origin;
      } catch {
        /* deny below */
      }
    }
    if (
      typeof origin !== 'string' ||
      !this.config.get('WEB_ORIGINS', { infer: true }).includes(origin)
    )
      throw new ForbiddenException('Origin is not allowed');
    const auth = await this.auth.authenticate(
      this.cookies.read({ headers: { cookie: client.handshake.headers.cookie } } as never),
    );
    if (!auth.user.emailVerifiedAt) throw new ForbiddenException('Verify your email');
    return auth;
  }
  afterInit(server: Namespace) {
    server.use((client, next) => {
      // Bound authentication handshakes before they can query the session store.
      // Forwarding headers are untrusted; use the actual Socket.IO peer address.
      const key =
        this.config.get('AUTH_RATE_NAMESPACE', { infer: true }) +
        ':engagement:connect:' +
        privateIdentifier(
          this.config.get('AUTH_SECRET', { infer: true }),
          client.handshake.address || 'unknown',
        );
      void this.redis
        .rateLimit(key, 60)
        .then((result) => {
          if (result.count > 600) throw new HttpException('Too many live connections', 429);
          return this.context(client);
        })
        .then((auth) => {
          client.data.engagementUserId = auth.user.id;
          next();
        })
        .catch((error: unknown) => {
          const denied = new Error('Live connection unavailable') as Error & { data: object };
          denied.data = this.error(error);
          next(denied);
        });
    });
  }
  async onModuleInit() {
    const subscriber = this.redis.createSubscriber();
    this.subscriber = subscriber;
    subscriber.on('error', () => this.logger.warn('Engagement subscription unavailable'));
    subscriber.on('message', (channel, message) => {
      if (channel !== this.channel() || message.length > 4096 || this.stopping) return;
      try {
        const notice = noticeSchema.parse(JSON.parse(message));
        if (notice.source !== this.instance) this.local(notice);
      } catch {
        this.logger.warn('Invalid engagement invalidation discarded');
      }
    });
    let ready!: () => void;
    const started = new Promise<void>((resolve) => {
      ready = resolve;
    });
    subscriber.on('ready', () => {
      void subscriber
        .subscribe(this.channel())
        .then(() => {
          ready();
          for (const client of this.server?.sockets.values() ?? [])
            if (client.data.engagement) this.queue(client);
        })
        .catch(() => this.logger.warn('Engagement subscription temporarily unavailable'));
    });
    let timer: ReturnType<typeof setTimeout> | undefined;
    await Promise.race([
      started,
      new Promise<void>((resolve) => {
        timer = setTimeout(resolve, 5000);
      }),
    ]);
    clearTimeout(timer);
  }
  async onModuleDestroy() {
    this.stopping = true;
    this.subscriber?.disconnect();
    await Promise.allSettled(
      [...this.pending.values()].flatMap((entry) => (entry.task ? [entry.task] : [])),
    );
    this.pending.clear();
  }
  handleDisconnect(client: Socket) {
    this.pending.delete(client);
  }
  private room(id: string) {
    return 'event:' + id;
  }
  private error(error: unknown) {
    if (error instanceof z.ZodError)
      return { code: 'INVALID_REQUEST', retryable: false, message: 'Invalid live request' };
    const status = error instanceof HttpException ? error.getStatus() : 503;
    return {
      code:
        status === 401 || status === 403
          ? 'AUTH_REQUIRED'
          : status === 404
            ? 'ROOM_UNAVAILABLE'
            : status === 429
              ? 'RATE_LIMITED'
              : 'TEMPORARILY_UNAVAILABLE',
      retryable: status >= 500,
      message: 'Live action unavailable',
    };
  }
  private membership(client: Socket) {
    const member = client.data.engagement as Membership | undefined;
    if (!member || !client.rooms.has(this.room(member.eventId)))
      throw new ForbiddenException('Join the event first');
    return member;
  }
  private async budget(client: Socket, action: 'join' | 'write') {
    const userId = client.data.engagementUserId as string | undefined;
    if (!userId) throw new ForbiddenException('Sign in');
    const key =
      this.config.get('AUTH_RATE_NAMESPACE', { infer: true }) +
      ':engagement:' +
      action +
      ':' +
      privateIdentifier(this.config.get('AUTH_SECRET', { infer: true }), userId);
    const limit = await this.redis.rateLimit(key, 60);
    if (limit.count > (action === 'join' ? 60 : 90))
      throw new HttpException('Too many live requests', 429);
  }
  private local(notice: Notice) {
    for (const id of this.server?.adapter.rooms.get(this.room(notice.eventId)) ?? []) {
      const client = this.server.sockets.get(id);
      if (client) this.queue(client, notice);
    }
  }
  private notify(eventId: string, kind: Notice['kind'], id: string) {
    if (this.stopping) return;
    const notice = noticeSchema.safeParse({ source: this.instance, eventId, kind, id });
    if (!notice.success) {
      this.logger.warn('Invalid engagement notification discarded');
      return;
    }
    this.local(notice.data);
    // Invalidation packets contain IDs only. Cookies, voter choices and question text stay local.
    void this.redis
      .publish(this.channel(), JSON.stringify(notice.data))
      .catch(() =>
        this.logger.warn('Engagement publication unavailable; room resync will recover'),
      );
  }
  emitResults(eventId: string, result: unknown) {
    this.notify(eventId, 'results', (result as { id: string }).id);
  }
  emitPoll(eventId: string, poll: unknown) {
    this.notify(eventId, 'poll', (poll as { id: string }).id);
  }
  emitQuestion(eventId: string, questionId: string) {
    this.notify(eventId, 'question', questionId);
  }
  // Kept for callers using the older full-list notification contract.
  emitQuestions(eventId: string, _questions: unknown) {
    this.notify(eventId, 'state', eventId);
  }
  private queue(client: Socket, notice?: Notice) {
    if (this.stopping || !client.connected) return;
    const member = client.data.engagement as Membership | undefined;
    if (!member) return;
    let entry = this.pending.get(client);
    if (!entry || entry.member.epoch !== member.epoch) {
      entry = { member, full: !notice, changes: new Map() };
      this.pending.set(client, entry);
    }
    if (notice) {
      entry.changes.set((notice.kind === 'question' ? 'question:' : 'poll:') + notice.id, notice);
      if (notice.kind === 'state') entry.full = true;
    } else entry.full = true;
    if (entry.task) return;
    const current = entry;
    current.task = this.flush(client, current).finally(() => {
      if (this.pending.get(client) !== current) return;
      this.pending.delete(client);
      if ((current.full || current.changes.size) && client.connected && !this.stopping)
        this.queue(client);
    });
  }
  private async flush(client: Socket, entry: Pending) {
    try {
      while (
        !this.stopping &&
        client.connected &&
        client.data.engagement === entry.member &&
        (entry.full || entry.changes.size)
      ) {
        const full = entry.full;
        entry.full = false;
        const notices = [...entry.changes.values()];
        entry.changes.clear();
        const auth = await this.context(client);
        const changes = full
          ? [undefined]
          : notices.map((notice) => ({
              kind: notice.kind === 'question' ? ('question' as const) : ('poll' as const),
              id: notice.id,
            }));
        for (const change of changes) {
          const state = await this.engagement.state(
            auth,
            entry.member.eventId,
            entry.member.view,
            change,
          );
          if (!client.connected || client.data.engagement !== entry.member) return;
          client.emit('room:state', state);
          if (entry.member.protocol < 2 && (!state.complete || notices.length))
            await this.legacy(client, auth, state, notices);
        }
      }
    } catch (error) {
      if (this.stopping || !client.connected || client.data.engagement !== entry.member) return;
      client.emit('room:error', this.error(error));
      if (!(error instanceof HttpException) || error.getStatus() >= 500) return;
      client.disconnect();
    }
  }
  private async legacy(
    client: Socket,
    auth: AuthContext,
    state: EngagementState,
    notices: Notice[],
  ) {
    for (const poll of state.polls)
      client.emit(
        notices.some((notice) => notice.kind === 'results' && notice.id === poll.id)
          ? 'poll:results'
          : 'poll:update',
        poll,
      );
    for (const poll of state.closedPolls)
      client.emit('poll:update', {
        ...poll,
        eventId: state.eventId,
        status: 'CLOSED',
        question: '',
        multiple: false,
        options: [],
        votedOptionIds: [],
      });
    if (notices.some((notice) => notice.kind === 'question' || notice.kind === 'state')) {
      const questions = await this.engagement.questions(auth, state.eventId);
      if (client.connected && client.data.engagement?.eventId === state.eventId)
        client.emit('questions:update', questions);
    }
  }
  @SubscribeMessage('room:join') async join(
    @ConnectedSocket() client: Socket,
    @MessageBody() input: unknown,
  ) {
    const epoch = Number(client.data.engagementEpoch ?? 0) + 1;
    client.data.engagementEpoch = epoch;
    try {
      const body = z
        .object({
          eventId: z.uuid(),
          view: engagementViewSchema.default('participant'),
          protocol: z.union([z.literal(1), z.literal(2)]).default(1),
        })
        .strict()
        .parse(input);
      await this.budget(client, 'join');
      const state = await this.engagement.state(
        await this.context(client),
        body.eventId,
        body.view,
      );
      if (!client.connected || client.data.engagementEpoch !== epoch) return;
      const previous = client.data.engagement as Membership | undefined;
      if (previous) await client.leave(this.room(previous.eventId));
      client.data.engagement = {
        eventId: body.eventId,
        view: body.view,
        protocol: body.protocol,
        epoch,
      } satisfies Membership;
      await client.join(this.room(body.eventId));
      client.emit('room:ready', { eventId: body.eventId });
      client.emit('room:state', state);
      // A fresh queued read closes the authorization/snapshot-to-room-join race.
      this.queue(client);
      return { ok: true };
    } catch (error) {
      client.emit('room:error', this.error(error));
      if (
        !(error instanceof z.ZodError) &&
        (!(error instanceof HttpException) || error.getStatus() >= 500)
      )
        return { ok: false };
      client.disconnect();
      return { ok: false };
    }
  }
  @SubscribeMessage('poll:vote') async vote(
    @ConnectedSocket() client: Socket,
    @MessageBody() input: unknown,
  ) {
    try {
      await this.budget(client, 'write');
      const body = z
        .object({ pollId: z.uuid(), optionIds: z.array(z.uuid()).min(1).max(20) })
        .strict()
        .parse(input);
      const member = this.membership(client);
      const result = await this.engagement.vote(
        await this.context(client),
        body.pollId,
        body.optionIds,
        member.eventId,
      );
      this.emitResults(result.eventId, result);
      client.emit('poll:confirmed', result);
      return { ok: true };
    } catch {
      client.emit('action:error', {
        code: 'ACTION_REJECTED',
        message: 'Vote could not be recorded',
      });
      return { ok: false };
    }
  }
  @SubscribeMessage('question:submit') async ask(
    @ConnectedSocket() client: Socket,
    @MessageBody() input: unknown,
  ) {
    try {
      await this.budget(client, 'write');
      const body = z
        .object({ eventId: z.uuid(), content: z.string().trim().min(1).max(1000) })
        .strict()
        .parse(input);
      const member = this.membership(client);
      if (member.eventId !== body.eventId) throw new ForbiddenException('Wrong room');
      const question = await this.engagement.ask(
        await this.context(client),
        body.eventId,
        body.content,
        { network: client.handshake.address },
      );
      this.emitQuestion(body.eventId, question.id);
      client.emit('question:confirmed', { id: question.id });
      return { ok: true };
    } catch {
      client.emit('action:error', {
        code: 'ACTION_REJECTED',
        message: 'Question could not be submitted',
      });
      return { ok: false };
    }
  }
  @SubscribeMessage('question:upvote') async upvote(
    @ConnectedSocket() client: Socket,
    @MessageBody() input: unknown,
  ) {
    try {
      await this.budget(client, 'write');
      const body = z.object({ questionId: z.uuid(), eventId: z.uuid() }).strict().parse(input);
      const member = this.membership(client);
      if (member.eventId !== body.eventId) throw new ForbiddenException('Wrong room');
      const result = await this.engagement.upvote(
        await this.context(client),
        body.questionId,
        member.eventId,
      );
      this.emitQuestion(result.eventId, body.questionId);
      return { ok: true };
    } catch {
      client.emit('action:error', {
        code: 'ACTION_REJECTED',
        message: 'Vote could not be recorded',
      });
      return { ok: false };
    }
  }
}

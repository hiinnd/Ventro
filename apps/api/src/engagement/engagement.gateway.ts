import {
  WebSocketGateway,
  SubscribeMessage,
  WebSocketServer,
  ConnectedSocket,
  MessageBody,
} from '@nestjs/websockets';
import { ForbiddenException } from '@nestjs/common';
import type { Server, Socket } from 'socket.io';
import { z } from 'zod';
import { AuthCookieService } from '../auth/auth.guards';
import { AuthService } from '../auth/auth.service';
import { ConfigService } from '@nestjs/config';
import type { Environment } from '../config/environment';
import { EngagementService } from './engagement.service';
@WebSocketGateway({ namespace: '/engagement', cors: { origin: true, credentials: true } })
export class EngagementGateway {
  @WebSocketServer() server!: Server;
  constructor(
    private readonly auth: AuthService,
    private readonly cookies: AuthCookieService,
    private readonly engagement: EngagementService,
    private readonly config: ConfigService<Environment, true>,
  ) {}
  private async context(client: Socket) {
    const request = { headers: { cookie: client.handshake.headers.cookie } } as never;
    const auth = await this.auth.authenticate(this.cookies.read(request));
    if (!auth.user.emailVerifiedAt) throw new ForbiddenException('Verify your email');
    return auth;
  }
  private room(id: string) {
    return 'event:' + id;
  }
  async handleConnection(client: Socket) {
    const origin = client.handshake.headers.origin;
    if (!origin || !this.config.get('WEB_ORIGINS', { infer: true }).includes(origin)) {
      client.disconnect();
      return;
    }
    try {
      await this.context(client);
    } catch {
      client.disconnect();
    }
  }
  private async broadcast(eventId: string, event: string, payload: unknown) {
    try {
      const clients = await this.server.in(this.room(eventId)).fetchSockets();
      await Promise.all(
        clients.map(async (client) => {
          try {
            await this.engagement.room(await this.context(client as unknown as Socket), eventId);
            client.emit(event, payload);
          } catch {
            await client.leave(this.room(eventId));
            client.disconnect();
          }
        }),
      );
    } catch {
      /* A disconnected adapter must not turn a committed write into a false failure. */
    }
  }
  emitResults(eventId: string, result: unknown) {
    void this.broadcast(eventId, 'poll:results', result);
  }
  emitPoll(eventId: string, poll: unknown) {
    if ((poll as { status?: string }).status === 'DRAFT') return;
    void this.broadcast(eventId, 'poll:update', poll);
  }
  emitQuestions(eventId: string, questions: unknown) {
    void this.broadcast(eventId, 'questions:update', questions);
  }
  @SubscribeMessage('room:join') async join(
    @ConnectedSocket() client: Socket,
    @MessageBody() body: { eventId: string },
  ) {
    try {
      body = z.object({ eventId: z.uuid() }).strict().parse(body);
      const auth = await this.context(client);
      await this.engagement.room(auth, body.eventId);
      await client.join(this.room(body.eventId));
      client.emit('room:ready', { eventId: body.eventId });
    } catch {
      client.emit('room:error', { message: 'Event room is unavailable' });
      client.disconnect();
    }
  }
  @SubscribeMessage('poll:vote') async vote(
    @ConnectedSocket() client: Socket,
    @MessageBody() body: { pollId: string; optionIds: string[] },
  ) {
    try {
      body = z
        .object({ pollId: z.uuid(), optionIds: z.array(z.uuid()).min(1).max(20) })
        .strict()
        .parse(body);
      const result = await this.engagement.vote(
        await this.context(client),
        body.pollId,
        body.optionIds,
      );
      await this.broadcast(result.eventId, 'poll:results', result);
      client.emit('poll:confirmed', result);
    } catch {
      client.emit('action:error', { message: 'Vote could not be recorded' });
    }
  }
  @SubscribeMessage('question:submit') async ask(
    @ConnectedSocket() client: Socket,
    @MessageBody() body: { eventId: string; content: string },
  ) {
    try {
      body = z
        .object({ eventId: z.uuid(), content: z.string().trim().min(1).max(1000) })
        .strict()
        .parse(body);
      await this.engagement.ask(await this.context(client), body.eventId, body.content, {
        network: client.handshake.address,
      });
      await this.broadcast(
        body.eventId,
        'questions:update',
        await this.engagement.questions(await this.context(client), body.eventId),
      );
    } catch {
      client.emit('action:error', { message: 'Question could not be submitted' });
    }
  }
  @SubscribeMessage('question:upvote') async upvote(
    @ConnectedSocket() client: Socket,
    @MessageBody() body: { questionId: string; eventId: string },
  ) {
    try {
      body = z.object({ questionId: z.uuid(), eventId: z.uuid() }).strict().parse(body);
      const auth = await this.context(client);
      const eventId = await this.engagement.questionEvent(auth, body.questionId);
      const rows = await this.engagement.upvote(auth, body.questionId);
      await this.broadcast(eventId, 'questions:update', rows);
    } catch {
      client.emit('action:error', { message: 'Vote could not be recorded' });
    }
  }
}

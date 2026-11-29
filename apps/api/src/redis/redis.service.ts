import { Injectable, type OnModuleDestroy } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import Redis from 'ioredis';
import { PinoLogger } from 'nestjs-pino';
import type { Environment } from '../config/environment';

@Injectable()
export class RedisService implements OnModuleDestroy {
  private readonly client: Redis;
  constructor(
    private readonly config: ConfigService<Environment, true>,
    logger: PinoLogger,
  ) {
    this.client = new Redis(config.get('REDIS_URL', { infer: true }), {
      connectTimeout: 2000,
      commandTimeout: 2000,
      maxRetriesPerRequest: 1,
      enableOfflineQueue: false,
      retryStrategy: (attempt) => Math.min(attempt * 250, 5000),
    });
    this.client.on('error', () => logger.warn('Redis connection unavailable'));
  }
  async ping(): Promise<void> {
    if ((await this.client.ping()) !== 'PONG') throw new Error('Redis did not respond to PING');
  }
  publish(channel: string, message: string) {
    return this.client.publish(channel, message);
  }
  createSubscriber() {
    return this.client.duplicate({ maxRetriesPerRequest: 1, enableOfflineQueue: false });
  }
  async rateLimit(key: string, seconds: number): Promise<{ count: number; retryAfter: number }> {
    const result = (await this.client.eval(
      "local n=redis.call('INCR',KEYS[1]); if n==1 then redis.call('EXPIRE',KEYS[1],ARGV[1]) end; return {n,redis.call('TTL',KEYS[1])}",
      1,
      key,
      String(seconds),
    )) as [number, number];
    return { count: result[0], retryAfter: Math.max(1, result[1]) };
  }
  bullConnection() {
    // Let BullMQ construct its supported client; retain URL TLS/database settings.
    const url = new URL(this.config.get('REDIS_URL', { infer: true }));
    return {
      host: url.hostname,
      port: Number(url.port || 6379),
      username: decodeURIComponent(url.username) || undefined,
      password: decodeURIComponent(url.password) || undefined,
      db: Number(url.pathname.slice(1) || 0),
      tls: url.protocol === 'rediss:' ? {} : undefined,
      maxRetriesPerRequest: null,
    };
  }
  onModuleDestroy(): void {
    this.client.disconnect();
  }
}

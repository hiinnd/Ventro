import { Injectable, type OnModuleDestroy, type OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '../generated/prisma/client';
import type { Environment } from '../config/environment';

@Injectable()
export class PrismaService extends PrismaClient implements OnModuleDestroy, OnModuleInit {
  private readonly production: boolean;

  constructor(config: ConfigService<Environment, true>) {
    super({
      adapter: new PrismaPg({
        connectionString: config.get('DATABASE_URL', { infer: true }),
        connectionTimeoutMillis: 10000,
        query_timeout: 15000,
        idleTimeoutMillis: 30000,
        max: 10,

        // Prisma's timestamp serialization must use a UTC PostgreSQL session.
        options: '-c timezone=UTC',
      }),

      transactionOptions: {
        maxWait: 5000,
        timeout: 10000,
      },
    });

    this.production = config.get('NODE_ENV', { infer: true }) === 'production';
  }

  async onModuleInit(): Promise<void> {
    if (!this.production) return;

    let unsafe: boolean | undefined;

    try {
      const rows = await this.$queryRaw<Array<{ unsafe: boolean }>>`
        SELECT (r.rolsuper OR r.rolcreatedb OR r.rolcreaterole OR r.rolbypassrls
          OR has_schema_privilege(r.oid, 'public', 'CREATE')
          OR pg_has_role(r.oid, d.datdba, 'MEMBER')
          OR EXISTS (
            SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
            WHERE n.nspname = 'public' AND c.relkind IN ('r', 'p', 'v', 'm', 'S', 'f')
              AND pg_has_role(r.oid, c.relowner, 'MEMBER')
          )) AS unsafe
        FROM pg_roles r JOIN pg_database d ON d.datname = current_database()
        WHERE r.rolname IN (current_user, session_user)`;

      unsafe = rows.length ? rows.some((row) => row.unsafe) : undefined;
    } catch {
      throw new Error('Production database privilege validation unavailable');
    }

    if (unsafe !== false) {
      throw new Error(
        'Production requires a non-owner runtime database role without privileged role flags or public schema CREATE access',
      );
    }
  }

  async ping(): Promise<void> {
    await this.$queryRaw`SELECT 1`;
  }

  async onModuleDestroy(): Promise<void> {
    await this.$disconnect();
  }
}

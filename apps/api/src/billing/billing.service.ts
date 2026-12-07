import { ConflictException, Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Environment } from '../config/environment';
import type { Prisma } from '../generated/prisma/client';
import { coreEntitlements, effectivePlan } from './billing.policy';

@Injectable()
export class BillingService {
  constructor(private readonly config: ConfigService<Environment, true>) {}
  async policy(tx: Prisma.TransactionClient, organizationId: string) {
    const subscription = await tx.organizationSubscription.findUnique({
      where: { organizationId },
    });
    const monetizationEnabled = this.config.get('MONETIZATION_ENABLED', { infer: true });
    const plan = monetizationEnabled ? effectivePlan(subscription) : 'FREE';
    const catalog = this.config.get('BILLING_PLAN_LIMITS', { infer: true });
    const launchLimits = { publishedEvents: 100, members: 25, registrationsPerEvent: 5000 };
    return {
      subscription,
      plan,
      limits: monetizationEnabled ? catalog[plan] : launchLimits,
      entitlements: coreEntitlements,
    };
  }
  async overview(tx: Prisma.TransactionClient, organizationId: string, page = 1) {
    const policy = await this.policy(tx, organizationId);
    const members = await tx.organizationMember.count({ where: { organizationId } });
    const publishedEvents = await tx.event.count({
      where: { organizationId, status: 'PUBLISHED' },
    });
    const items = await tx.subscriptionChange.findMany({
      where: { organizationId },
      orderBy: { revision: 'desc' },
      take: 25,
      skip: (page - 1) * 25,
      select: {
        id: true,
        plan: true,
        state: true,
        endsAt: true,
        reason: true,
        revision: true,
        createdAt: true,
      },
    });
    const total = await tx.subscriptionChange.count({ where: { organizationId } });
    return {
      ...policy,
      catalog: this.config.get('BILLING_PLAN_LIMITS', { infer: true }),
      usage: { members, publishedEvents },
      history: { items, total, page, pageSize: 25 },
      paymentsEnabled: false as const,
      provider: null,
      source: 'MANUAL' as const,
    };
  }
  // Call only while holding the organization's existing write lock.
  async assertPublish(tx: Prisma.TransactionClient, organizationId: string) {
    const { limits } = await this.policy(tx, organizationId);
    if (
      (await tx.event.count({ where: { organizationId, status: 'PUBLISHED' } })) >=
      limits.publishedEvents
    )
      throw new ConflictException('Published event safety quota reached');
  }
  async assertMember(tx: Prisma.TransactionClient, organizationId: string) {
    const { limits } = await this.policy(tx, organizationId);
    if ((await tx.organizationMember.count({ where: { organizationId } })) >= limits.members)
      throw new ConflictException('Organization member safety quota reached');
  }
  // Registration already locks organization FOR SHARE then event FOR UPDATE.
  async assertRegistration(tx: Prisma.TransactionClient, organizationId: string, eventId: string) {
    const { limits } = await this.policy(tx, organizationId);
    if (
      (await tx.registration.count({ where: { eventId, status: 'CONFIRMED' } })) >=
      limits.registrationsPerEvent
    )
      throw new ConflictException('Event registration safety quota reached');
  }
}

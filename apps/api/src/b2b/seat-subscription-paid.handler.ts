import { Injectable, type OnModuleInit } from '@nestjs/common';
import type { OutboxEventRow, OutboxHandler } from '../platform/outbox-handler';
import { OutboxHandlerRegistry } from '../platform/outbox-handler.registry';
import { OrganizationsRepository } from './organizations.repository';

interface SeatSubscriptionPaidPayload {
  orgSubscriptionId?: string;
}

/**
 * Activates an org seat subscription once payments confirms its invoice is paid (TD §2.9). Subscribes to
 * the `org_subscription.paid` outbox event the payments context emits on fulfilment — keeping the money
 * confirmation (payments) and the subscription lifecycle (B2B) decoupled (§7). IDEMPOTENT: setting the
 * status is naturally repeatable, so an at-least-once redelivery is a no-op (CLAUDE.md §10).
 */
@Injectable()
export class SeatSubscriptionPaidHandler implements OutboxHandler, OnModuleInit {
  readonly eventType = 'org_subscription.paid';

  constructor(
    private readonly repo: OrganizationsRepository,
    private readonly registry: OutboxHandlerRegistry,
  ) {}

  onModuleInit(): void {
    this.registry.register(this);
  }

  async handle(event: OutboxEventRow): Promise<void> {
    const payload = (event.payload ?? {}) as SeatSubscriptionPaidPayload;
    if (!payload.orgSubscriptionId) return;
    await this.repo.activateSubscription(payload.orgSubscriptionId);
  }
}

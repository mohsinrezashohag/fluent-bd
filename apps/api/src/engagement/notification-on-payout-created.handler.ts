import { Inject, Injectable, type OnModuleInit } from '@nestjs/common';
import { DRIZZLE } from '../database/database.tokens';
import type { DrizzleDB } from '../database/drizzle.types';
import { notifications } from '../database/schema';
import type { OutboxEventRow, OutboxHandler } from '../platform/outbox-handler';
import { OutboxHandlerRegistry } from '../platform/outbox-handler.registry';

/**
 * Engagement notifies a tutor when a payout is created for them (TD §2.10). It subscribes to the
 * `payout.created` outbox event — never calling the payouts context — keeping the dependency arrow
 * engagement → platform (§7). Idempotent: the notification's id IS the source event id, so an
 * at-least-once re-delivery hits `onConflictDoNothing` and is a no-op (CLAUDE.md §10).
 */
@Injectable()
export class NotificationOnPayoutCreatedHandler implements OutboxHandler, OnModuleInit {
  readonly eventType = 'payout.created';

  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly registry: OutboxHandlerRegistry,
  ) {}

  onModuleInit(): void {
    this.registry.register(this);
  }

  async handle(event: OutboxEventRow): Promise<void> {
    const payload = event.payload as { tutorUserId?: string } | null;
    const tutorUserId = payload?.tutorUserId;
    if (!tutorUserId) return; // nothing to notify

    await this.db
      .insert(notifications)
      .values({
        id: event.id, // deterministic ⇒ re-delivery is a no-op
        userId: tutorUserId,
        channel: 'inapp',
        template: 'payout_created',
        payload: event.payload,
        status: 'queued',
      })
      .onConflictDoNothing({ target: notifications.id });
  }
}

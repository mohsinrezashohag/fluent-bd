import {
  Inject,
  Injectable,
  Logger,
  type OnApplicationBootstrap,
  type OnModuleDestroy,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { and, asc, eq, isNull } from 'drizzle-orm';
import { DRIZZLE } from '../database/database.tokens';
import type { DrizzleDB } from '../database/drizzle.types';
import { outboxEvents } from '../database/schema';
import { OutboxHandlerRegistry } from './outbox-handler.registry';

const DEFAULT_BATCH = 100;

/**
 * Outbox relay — the async plane (TD §1.3/§0.8). Polls unpublished `outbox_events`, dispatches each to
 * its registered in-process handlers, then stamps `published_at`. Delivery is AT-LEAST-ONCE: an event
 * is marked published only AFTER its handlers succeed, so a crash mid-dispatch re-delivers it — safe
 * because handlers are idempotent (CLAUDE.md §10). In the pilot a single unref'd interval drives it;
 * production uses a BullMQ-scheduled job (§3), and multi-instance would add `FOR UPDATE SKIP LOCKED`.
 */
@Injectable()
export class OutboxRelay implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly logger = new Logger(OutboxRelay.name);
  private timer: NodeJS.Timeout | null = null;

  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly registry: OutboxHandlerRegistry,
    private readonly config: ConfigService,
  ) {}

  /** Poll one batch, dispatch, mark published. Returns the number of events processed. */
  async runOnce(batchSize = DEFAULT_BATCH): Promise<number> {
    const events = await this.pollUnpublished(batchSize);
    let processed = 0;
    for (const event of events) {
      try {
        for (const handler of this.registry.handlersFor(event.eventType)) {
          await handler.handle(event);
        }
        await this.markPublished(event.id);
        processed += 1;
      } catch (err) {
        // Leave it unpublished so the next poll retries it (at-least-once); don't block the batch.
        this.logger.error(
          `Dispatch failed for event ${event.id} (${event.eventType})`,
          err as Error,
        );
      }
    }
    return processed;
  }

  /** Unpublished events, oldest first. The predicate matches the partial index
   *  `outbox_events_unpublished_idx … WHERE published_at IS NULL` exactly so the planner uses it. */
  private pollUnpublished(limit: number) {
    return this.db
      .select()
      .from(outboxEvents)
      .where(isNull(outboxEvents.publishedAt))
      .orderBy(asc(outboxEvents.createdAt))
      .limit(limit);
  }

  /** Stamp published; the `published_at IS NULL` guard makes a concurrent double-mark a no-op. */
  private async markPublished(id: string): Promise<void> {
    await this.db
      .update(outboxEvents)
      .set({ publishedAt: new Date(), updatedAt: new Date() })
      .where(and(eq(outboxEvents.id, id), isNull(outboxEvents.publishedAt)));
  }

  onApplicationBootstrap(): void {
    const pollMs = this.config.get<number>('async.relayPollMs', 0);
    if (pollMs <= 0 || process.env.NODE_ENV === 'test') return; // off under test / when disabled
    this.timer = setInterval(() => {
      void this.runOnce().catch((err) => this.logger.error('Relay tick failed', err as Error));
    }, pollMs);
    this.timer.unref(); // never keep the process alive on the relay's account
    this.logger.log(`Outbox relay polling every ${pollMs}ms`);
  }

  onModuleDestroy(): void {
    if (this.timer) clearInterval(this.timer);
  }
}

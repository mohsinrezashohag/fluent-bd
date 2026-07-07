import { Inject, Injectable } from '@nestjs/common';
import { DRIZZLE } from '../database/database.tokens';
import type { DrizzleDB, DrizzleTx } from '../database/drizzle.types';
import { outboxEvents } from '../database/schema';

export interface OutboxEventInput {
  aggregateType: string;
  aggregateId: string;
  eventType: string;
  payload?: Record<string, unknown>;
}

/**
 * The domain-event outbox (TD §0.8/§2.10) — the decoupling seam other contexts emit state changes
 * through, so async workers/integrations can consume them without coupling to the producer (§7).
 * Platform context's public interface; `writeWithinTx` lets a caller make the emit atomic with its
 * state change. Events are unpublished (`published_at` null) until a relay picks them up.
 */
@Injectable()
export class OutboxService {
  constructor(@Inject(DRIZZLE) private readonly db: DrizzleDB) {}

  async write(event: OutboxEventInput): Promise<void> {
    await this.db.transaction((tx) => this.writeWithinTx(tx, event));
  }

  async writeWithinTx(tx: DrizzleTx, event: OutboxEventInput): Promise<void> {
    await tx.insert(outboxEvents).values({
      aggregateType: event.aggregateType,
      aggregateId: event.aggregateId,
      eventType: event.eventType,
      payload: event.payload ?? {},
    });
  }
}

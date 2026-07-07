import type { outboxEvents } from '../database/schema';

/** A row read from the outbox by the relay (aggregateType, aggregateId, eventType, payload, …). */
export type OutboxEventRow = typeof outboxEvents.$inferSelect;

/**
 * An in-process consumer of outbox events (the async plane, TD §1.3). A handler declares the one
 * `eventType` it consumes; `handle` MUST be idempotent — the relay is at-least-once, so the same event
 * may be delivered more than once and a replay must be a no-op (CLAUDE.md §10).
 */
export interface OutboxHandler {
  readonly eventType: string;
  handle(event: OutboxEventRow): Promise<void>;
}

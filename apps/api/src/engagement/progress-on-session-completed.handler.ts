import { Inject, Injectable, type OnModuleInit } from '@nestjs/common';
import { DRIZZLE } from '../database/database.tokens';
import type { DrizzleDB } from '../database/drizzle.types';
import type { OutboxEventRow, OutboxHandler } from '../platform/outbox-handler';
import { OutboxHandlerRegistry } from '../platform/outbox-handler.registry';
import { ProgressRepository } from './progress.repository';
import { utcDateStr } from './progress.util';

interface SessionCompletedPayload {
  sessionId?: string;
  learnerUserId?: string;
  trackId?: string | null;
  minutes?: number;
}

/**
 * Learner progress reacts to a completed lesson (engagement, TD §2.10) — advancing the streak, lesson
 * and minute totals, and per-track totals. Subscribes to `session.completed` via the outbox (never
 * calls the sessions context, §7). IDEMPOTENT: a `progress_applied` marker (unique session_id) gates
 * the increment in one transaction, so an at-least-once re-delivery is a no-op (CLAUDE.md §10). No AI
 * band scoring — `predicted_band` stays a dormant Stage-2 slot (§2).
 */
@Injectable()
export class ProgressOnSessionCompletedHandler implements OutboxHandler, OnModuleInit {
  readonly eventType = 'session.completed';

  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly progress: ProgressRepository,
    private readonly registry: OutboxHandlerRegistry,
  ) {}

  onModuleInit(): void {
    this.registry.register(this);
  }

  async handle(event: OutboxEventRow): Promise<void> {
    const payload = (event.payload ?? {}) as SessionCompletedPayload;
    const { sessionId, learnerUserId } = payload;
    if (!sessionId || !learnerUserId) return;

    const minutes = typeof payload.minutes === 'number' ? payload.minutes : 0;
    const trackId = payload.trackId ?? null;
    // The event's emit time is the lesson's day — deterministic for the streak (and on re-delivery).
    const activityDate = utcDateStr(event.createdAt);

    await this.db.transaction(async (tx) => {
      const fresh = await this.progress.markAppliedWithinTx(tx, sessionId, learnerUserId);
      if (!fresh) return; // already applied — idempotent no-op
      await this.progress.bumpOverallWithinTx(tx, learnerUserId, activityDate, minutes);
      if (trackId) {
        await this.progress.bumpTrackWithinTx(tx, learnerUserId, trackId, activityDate, minutes);
      }
    });
  }
}

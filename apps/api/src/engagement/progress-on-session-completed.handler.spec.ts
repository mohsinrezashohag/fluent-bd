import { randomUUID } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { PGlite } from '@electric-sql/pglite';
import { drizzle } from 'drizzle-orm/pglite';
import type { DrizzleDB } from '../database/drizzle.types';
import * as schema from '../database/schema';
import type { OutboxEventRow } from '../platform/outbox-handler';
import { OutboxHandlerRegistry } from '../platform/outbox-handler.registry';
import { ProgressOnSessionCompletedHandler } from './progress-on-session-completed.handler';
import { ProgressRepository } from './progress.repository';

const MIGRATIONS_DIR = join(__dirname, '../../../../db/migrations');

interface EventOpts {
  learner?: string;
  session?: string;
  trackId?: string | null;
  minutes?: number;
  day: string; // YYYY-MM-DD — the lesson day (event.createdAt)
}

function event(opts: EventOpts): OutboxEventRow {
  const sessionId = opts.session ?? randomUUID();
  const now = new Date();
  return {
    id: randomUUID(),
    createdAt: new Date(`${opts.day}T12:00:00.000Z`),
    updatedAt: now,
    deletedAt: null,
    metadata: {},
    aggregateType: 'session',
    aggregateId: sessionId,
    eventType: 'session.completed',
    payload: {
      sessionId,
      learnerUserId: opts.learner,
      trackId: opts.trackId ?? null,
      minutes: opts.minutes ?? 30,
    },
    publishedAt: null,
  } as OutboxEventRow;
}

describe('ProgressOnSessionCompletedHandler (PGlite)', () => {
  let pg: PGlite;
  let handler: ProgressOnSessionCompletedHandler;

  beforeAll(async () => {
    pg = await PGlite.create();
    for (const file of readdirSync(MIGRATIONS_DIR)
      .filter((f) => f.endsWith('.sql'))
      .sort()) {
      await pg.exec(readFileSync(join(MIGRATIONS_DIR, file), 'utf8'));
    }
    const db = drizzle(pg, { schema, casing: 'snake_case' }) as unknown as DrizzleDB;
    handler = new ProgressOnSessionCompletedHandler(
      db,
      new ProgressRepository(db),
      new OutboxHandlerRegistry(),
    );
  });

  afterAll(async () => {
    await pg.close();
  });

  async function overall(learner: string): Promise<{
    streak: number;
    lastActive: string | null;
    lessons: number;
    minutes: number;
  } | null> {
    const r = await pg.query<{
      streak: number;
      last_active: string | null;
      lessons: number;
      minutes: number;
    }>(
      `select streak_days as streak, last_active_on::text as last_active,
              coalesce((totals->>'lessons')::int,0) as lessons, coalesce((totals->>'minutes')::int,0) as minutes
       from learner_progress where learner_user_id=$1 and track_id is null`,
      [learner],
    );
    const row = r.rows[0];
    return row
      ? {
          streak: row.streak,
          lastActive: row.last_active,
          lessons: row.lessons,
          minutes: row.minutes,
        }
      : null;
  }
  async function trackTotals(
    learner: string,
    trackId: string,
  ): Promise<{ lessons: number; minutes: number } | null> {
    const r = await pg.query<{ lessons: number; minutes: number }>(
      `select coalesce((totals->>'lessons')::int,0) as lessons, coalesce((totals->>'minutes')::int,0) as minutes
       from learner_progress where learner_user_id=$1 and track_id=$2`,
      [learner, trackId],
    );
    return r.rows[0] ?? null;
  }
  async function appliedCount(sessionId: string): Promise<number> {
    const r = await pg.query<{ n: string }>(
      `select count(*) as n from progress_applied where session_id=$1`,
      [sessionId],
    );
    return Number(r.rows[0]!.n);
  }

  it('creates the overall row on the first completed session', async () => {
    const learner = randomUUID();
    await handler.handle(event({ learner, minutes: 45, day: '2026-06-01' }));
    expect(await overall(learner)).toEqual({
      streak: 1,
      lastActive: '2026-06-01',
      lessons: 1,
      minutes: 45,
    });
  });

  it('is idempotent: re-delivering the same session does not double-count', async () => {
    const learner = randomUUID();
    const session = randomUUID();
    const e = event({ learner, session, minutes: 30, day: '2026-06-01' });

    await handler.handle(e);
    await handler.handle(e); // at-least-once redelivery

    expect((await overall(learner))?.lessons).toBe(1);
    expect(await appliedCount(session)).toBe(1);
  });

  it('advances the streak on consecutive days, holds on the same day, resets after a gap', async () => {
    const learner = randomUUID();
    await handler.handle(event({ learner, day: '2026-06-01' })); // streak 1
    await handler.handle(event({ learner, day: '2026-06-02' })); // +1 → 2
    expect((await overall(learner))?.streak).toBe(2);

    await handler.handle(event({ learner, day: '2026-06-02' })); // same day, new session
    const sameDay = await overall(learner);
    expect(sameDay?.streak).toBe(2); // unchanged
    expect(sameDay?.lessons).toBe(3); // but counted

    await handler.handle(event({ learner, day: '2026-06-06' })); // gap → reset
    const afterGap = await overall(learner);
    expect(afterGap?.streak).toBe(1);
    expect(afterGap?.lastActive).toBe('2026-06-06');
    expect(afterGap?.lessons).toBe(4);
  });

  it('tracks per-track totals when the session has a track (streak stays learner-level)', async () => {
    const learner = randomUUID();
    const track = randomUUID();
    await handler.handle(event({ learner, trackId: track, minutes: 20, day: '2026-06-01' }));
    await handler.handle(event({ learner, trackId: track, minutes: 25, day: '2026-06-02' }));

    expect(await trackTotals(learner, track)).toEqual({ lessons: 2, minutes: 45 });
    expect((await overall(learner))?.streak).toBe(2); // streak on the overall row
  });

  it('no-ops when the event has no learner', async () => {
    await expect(handler.handle(event({ day: '2026-06-01' }))).resolves.toBeUndefined();
  });
});

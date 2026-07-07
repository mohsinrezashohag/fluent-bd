import { randomUUID } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { PGlite } from '@electric-sql/pglite';
import { drizzle } from 'drizzle-orm/pglite';
import type { DrizzleDB } from '../database/drizzle.types';
import * as schema from '../database/schema';
import { ProgressRepository } from './progress.repository';
import { ProgressService } from './progress.service';

const MIGRATIONS_DIR = join(__dirname, '../../../../db/migrations');
const NOW = new Date('2026-06-10T08:00:00.000Z'); // "today" = 2026-06-10

describe('ProgressService (PGlite — read surface)', () => {
  let pg: PGlite;
  let service: ProgressService;

  beforeAll(async () => {
    pg = await PGlite.create();
    for (const file of readdirSync(MIGRATIONS_DIR)
      .filter((f) => f.endsWith('.sql'))
      .sort()) {
      await pg.exec(readFileSync(join(MIGRATIONS_DIR, file), 'utf8'));
    }
    const db = drizzle(pg, { schema, casing: 'snake_case' }) as unknown as DrizzleDB;
    service = new ProgressService(new ProgressRepository(db));
  });

  afterAll(async () => {
    await pg.close();
  });

  async function seedOverall(
    learner: string,
    streak: number,
    lastActive: string,
    lessons: number,
    minutes: number,
  ): Promise<void> {
    await pg.query(
      `insert into learner_progress (learner_user_id, track_id, streak_days, last_active_on, totals)
       values ($1, null, $2, $3, $4::jsonb)`,
      [learner, streak, lastActive, JSON.stringify({ lessons, minutes })],
    );
  }
  async function seedTrack(
    learner: string,
    trackId: string,
    lessons: number,
    minutes: number,
  ): Promise<void> {
    await pg.query(
      `insert into learner_progress (learner_user_id, track_id, totals) values ($1,$2,$3::jsonb)`,
      [learner, trackId, JSON.stringify({ lessons, minutes })],
    );
  }

  it('returns an all-zero view for a learner with no progress', async () => {
    const view = await service.get(randomUUID(), NOW);
    expect(view).toEqual({
      totals: { lessons: 0, minutes: 0 },
      streak: { current: 0, lastActiveOn: null },
      tracks: [],
    });
  });

  it('returns totals + a live streak when last active today or yesterday', async () => {
    const today = randomUUID();
    await seedOverall(today, 5, '2026-06-10', 12, 360);
    const a = await service.get(today, NOW);
    expect(a.totals).toEqual({ lessons: 12, minutes: 360 });
    expect(a.streak).toEqual({ current: 5, lastActiveOn: '2026-06-10' });

    const yesterday = randomUUID();
    await seedOverall(yesterday, 3, '2026-06-09', 4, 90);
    expect((await service.get(yesterday, NOW)).streak.current).toBe(3); // still live
  });

  it('reports current streak 0 when the streak is broken (last active before yesterday)', async () => {
    const learner = randomUUID();
    await seedOverall(learner, 7, '2026-06-07', 20, 600);
    const view = await service.get(learner, NOW);
    expect(view.streak).toEqual({ current: 0, lastActiveOn: '2026-06-07' }); // broken
    expect(view.totals).toEqual({ lessons: 20, minutes: 600 }); // totals preserved
  });

  it('returns per-track completion', async () => {
    const learner = randomUUID();
    const ielts = randomUUID();
    const general = randomUUID();
    await seedOverall(learner, 1, '2026-06-10', 3, 90);
    await seedTrack(learner, ielts, 2, 60);
    await seedTrack(learner, general, 1, 30);

    const view = await service.get(learner, NOW);
    const byTrack = Object.fromEntries(view.tracks.map((t) => [t.trackId, t]));
    expect(byTrack[ielts]).toEqual({ trackId: ielts, lessons: 2, minutes: 60 });
    expect(byTrack[general]).toEqual({ trackId: general, lessons: 1, minutes: 30 });
  });
});

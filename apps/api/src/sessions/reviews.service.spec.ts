import { randomUUID } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { ConflictException, ForbiddenException } from '@nestjs/common';
import { PGlite } from '@electric-sql/pglite';
import { drizzle } from 'drizzle-orm/pglite';
import type { DrizzleDB } from '../database/drizzle.types';
import * as schema from '../database/schema';
import { TutorProfilesRepository } from '../identity/tutor-profiles.repository';
import { TutorRatingService } from '../identity/tutor-rating.service';
import { ReviewsRepository } from './reviews.repository';
import { ReviewsService } from './reviews.service';
import { SessionsRepository } from './sessions.repository';

const MIGRATIONS_DIR = join(__dirname, '../../../../db/migrations');

describe('ReviewsService (PGlite)', () => {
  let pg: PGlite;
  let service: ReviewsService;

  beforeAll(async () => {
    pg = await PGlite.create();
    for (const file of readdirSync(MIGRATIONS_DIR)
      .filter((f) => f.endsWith('.sql'))
      .sort()) {
      await pg.exec(readFileSync(join(MIGRATIONS_DIR, file), 'utf8'));
    }
    const db = drizzle(pg, { schema, casing: 'snake_case' }) as unknown as DrizzleDB;
    service = new ReviewsService(
      db,
      new ReviewsRepository(db),
      new SessionsRepository(db),
      new TutorRatingService(new TutorProfilesRepository(db)),
    );
  });

  afterAll(async () => {
    await pg.close();
  });

  async function tutor(): Promise<string> {
    const id = (
      await pg.query<{ id: string }>(`insert into users (phone) values ($1) returning id`, [
        `+8801${Math.floor(100000000 + Math.random() * 800000000)}`,
      ])
    ).rows[0]!.id;
    await pg.query(`insert into tutor_profiles (user_id, status) values ($1,'verified')`, [id]);
    return id;
  }
  async function session(learner: string, tutorId: string, status = 'completed'): Promise<string> {
    const r = await pg.query<{ id: string }>(
      `insert into sessions (type, learner_user_id, tutor_user_id, mode, status)
       values ('human_1on1',$1,$2,'video',$3) returning id`,
      [learner, tutorId, status],
    );
    return r.rows[0]!.id;
  }
  async function rating(tutorId: string): Promise<{ avg: string; count: number }> {
    const r = await pg.query<{ avg: string; count: number }>(
      `select rating_avg as avg, rating_count as count from tutor_profiles where user_id=$1`,
      [tutorId],
    );
    return r.rows[0]!;
  }

  it('a learner review writes a row and recomputes the tutor rating (through identity)', async () => {
    const learner = randomUUID();
    const t = await tutor();
    const review = await service.submit(await session(learner, t), learner, {
      score: 5,
      text: 'great',
    });

    expect(review.score).toBe(5);
    expect(review.rateeUserId).toBe(t);
    expect(await rating(t)).toEqual({ avg: '5.00', count: 1 });
  });

  it('recomputes the average across multiple reviews', async () => {
    const t = await tutor();
    const l1 = randomUUID();
    const l2 = randomUUID();
    await service.submit(await session(l1, t), l1, { score: 5 });
    await service.submit(await session(l2, t), l2, { score: 3 });
    expect(await rating(t)).toEqual({ avg: '4.00', count: 2 }); // (5+3)/2
  });

  it('rejects a second review of the same session by the same rater (409)', async () => {
    const learner = randomUUID();
    const s = await session(learner, await tutor());
    await service.submit(s, learner, { score: 4 });
    await expect(service.submit(s, learner, { score: 2 })).rejects.toBeInstanceOf(
      ConflictException,
    );
  });

  it('two-way: a tutor reviewing the learner writes a row but does not change the tutor rating', async () => {
    const learner = randomUUID();
    const t = await tutor();
    const s = await session(learner, t);

    const review = await service.submit(s, t, { score: 4 }); // tutor rates learner
    expect(review.rateeUserId).toBe(learner);
    expect(await rating(t)).toEqual({ avg: '0.00', count: 0 }); // tutor's own rating untouched
  });

  it('forbids a non-participant (403) and a non-completed session (409)', async () => {
    const learner = randomUUID();
    const t = await tutor();
    await expect(
      service.submit(await session(learner, t), randomUUID(), { score: 5 }),
    ).rejects.toBeInstanceOf(ForbiddenException);

    await expect(
      service.submit(await session(learner, t, 'active'), learner, { score: 5 }),
    ).rejects.toBeInstanceOf(ConflictException);
  });

  it('lists a tutor’s reviews newest-first, cursor-paginated', async () => {
    const t = await tutor();
    const ids: string[] = [];
    for (let i = 0; i < 3; i++) {
      const learner = randomUUID();
      const review = await service.submit(await session(learner, t), learner, { score: 4 });
      ids.push(review.id);
    }
    const newestFirst = [...ids].reverse();

    const seen: string[] = [];
    let cursor: string | null = null;
    for (let i = 0; i < 10; i++) {
      const page = await service.listForTutor(t, 2, cursor);
      seen.push(...page.reviews.map((r) => r.id));
      cursor = page.nextCursor;
      if (!cursor) break;
    }
    expect(seen).toEqual(newestFirst);
    expect(new Set(seen).size).toBe(3);
  });
});

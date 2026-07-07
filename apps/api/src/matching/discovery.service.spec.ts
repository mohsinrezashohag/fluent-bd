import { randomUUID } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { NotFoundException } from '@nestjs/common';
import { PGlite } from '@electric-sql/pglite';
import { drizzle } from 'drizzle-orm/pglite';
import type { DrizzleDB } from '../database/drizzle.types';
import * as schema from '../database/schema';
import { seed } from '../database/seed';
import { TutorDirectoryService } from '../identity/tutor-directory.service';
import { TutorProfilesRepository } from '../identity/tutor-profiles.repository';
import { DiscoveryService } from './discovery.service';
import { PresenceService } from './presence.service';
import { DbPresenceStore } from './presence.store';

const MIGRATIONS_DIR = join(__dirname, '../../../../db/migrations');

interface TutorSeed {
  status?: 'pending' | 'verified';
  accentId?: string | null;
  ratingAvg?: string;
  trackIds?: string[];
  online?: boolean;
}

describe('DiscoveryService (PGlite — tutor discovery)', () => {
  let pg: PGlite;
  let discovery: DiscoveryService;
  let presence: PresenceService;
  let ielts: string;
  let general: string;
  let accentBd: string;
  let accentUk: string;

  beforeAll(async () => {
    pg = await PGlite.create();
    for (const file of readdirSync(MIGRATIONS_DIR)
      .filter((f) => f.endsWith('.sql'))
      .sort()) {
      await pg.exec(readFileSync(join(MIGRATIONS_DIR, file), 'utf8'));
    }
    const db = drizzle(pg, { schema, casing: 'snake_case' }) as unknown as DrizzleDB;
    await seed(db);
    ielts = (await pg.query<{ id: string }>(`select id from tracks where code='ielts' limit 1`))
      .rows[0]!.id;
    general = (await pg.query<{ id: string }>(`select id from tracks where code='general' limit 1`))
      .rows[0]!.id;
    accentBd = (
      await pg.query<{ id: string }>(
        `insert into accents (code,label) values ('bd','BD') returning id`,
      )
    ).rows[0]!.id;
    accentUk = (
      await pg.query<{ id: string }>(
        `insert into accents (code,label) values ('uk','UK') returning id`,
      )
    ).rows[0]!.id;

    presence = new PresenceService(new DbPresenceStore(db));
    discovery = new DiscoveryService(
      new TutorDirectoryService(new TutorProfilesRepository(db)),
      presence,
    );
  });

  afterAll(async () => {
    await pg.close();
  });

  async function createTutor(s: TutorSeed = {}): Promise<string> {
    const userId = (
      await pg.query<{ id: string }>(`insert into users (phone) values ($1) returning id`, [
        `+8801${Math.floor(100000000 + Math.random() * 800000000)}`,
      ])
    ).rows[0]!.id;
    await pg.query(
      `insert into tutor_profiles (user_id, status, accent_id, rating_avg) values ($1,$2,$3,$4)`,
      [userId, s.status ?? 'verified', s.accentId ?? null, s.ratingAvg ?? '0'],
    );
    for (const trackId of s.trackIds ?? []) {
      await pg.query(`insert into tutor_tracks (tutor_id, track_id) values ($1,$2)`, [
        userId,
        trackId,
      ]);
    }
    if (s.online) await presence.setOnline(userId, true);
    return userId;
  }

  it('returns only VERIFIED tutors (pending are not discoverable)', async () => {
    const verified = await createTutor({ status: 'verified' });
    const pending = await createTutor({ status: 'pending' });

    const ids = (await discovery.discover({}, 100, null)).tutors.map((t) => t.userId);
    expect(ids).toContain(verified);
    expect(ids).not.toContain(pending);
  });

  it('filters by track, accent, and minimum rating', async () => {
    const ieltsTutor = await createTutor({
      trackIds: [ielts],
      accentId: accentBd,
      ratingAvg: '4.50',
    });
    const generalTutor = await createTutor({
      trackIds: [general],
      accentId: accentUk,
      ratingAvg: '2.00',
    });

    const byTrack = (await discovery.discover({ trackId: ielts }, 100, null)).tutors.map(
      (t) => t.userId,
    );
    expect(byTrack).toContain(ieltsTutor);
    expect(byTrack).not.toContain(generalTutor);

    const byAccent = (await discovery.discover({ accentId: accentUk }, 100, null)).tutors.map(
      (t) => t.userId,
    );
    expect(byAccent).toContain(generalTutor);
    expect(byAccent).not.toContain(ieltsTutor);

    const byRating = (await discovery.discover({ minRating: 4 }, 100, null)).tutors.map(
      (t) => t.userId,
    );
    expect(byRating).toContain(ieltsTutor);
    expect(byRating).not.toContain(generalTutor);
  });

  it('online=true returns only online verified tutors, with the card flag set', async () => {
    const onlineTutor = await createTutor({ online: true });
    const offlineTutor = await createTutor({ online: false });
    // A pending tutor that is "online" must still be excluded (verified gate beats presence).
    await createTutor({ status: 'pending', online: true });

    const page = await discovery.discover({ online: true }, 100, null);
    const ids = page.tutors.map((t) => t.userId);
    expect(ids).toContain(onlineTutor);
    expect(ids).not.toContain(offlineTutor);
    expect(page.tutors.every((t) => t.online)).toBe(true);
  });

  it('sorts by rating desc and paginates with a cursor (no overlap, terminates)', async () => {
    // Fresh ratings so ordering is deterministic for this assertion.
    const high = await createTutor({ ratingAvg: '5.00' });
    const mid = await createTutor({ ratingAvg: '4.00' });
    const low = await createTutor({ ratingAvg: '3.50' });

    const wanted = new Set([high, mid, low]);
    const seen: string[] = [];
    let cursor: string | null = null;
    for (let i = 0; i < 50; i++) {
      const page = await discovery.discover({ minRating: 3.5 }, 2, cursor);
      seen.push(...page.tutors.map((t) => t.userId));
      cursor = page.nextCursor;
      if (!cursor) break;
    }
    // Highest rating first within our set.
    const ordered = seen.filter((id) => wanted.has(id));
    expect(ordered).toEqual([high, mid, low]);
    expect(new Set(ordered).size).toBe(3); // no duplicates across pages
  });

  it('getOne returns a verified card and 404s otherwise', async () => {
    const tutor = await createTutor({ trackIds: [ielts], ratingAvg: '4.00' });
    const card = await discovery.getOne(tutor);
    expect(card.userId).toBe(tutor);
    expect(card.trackIds).toEqual([ielts]);

    const pending = await createTutor({ status: 'pending' });
    await expect(discovery.getOne(pending)).rejects.toBeInstanceOf(NotFoundException);
    await expect(discovery.getOne(randomUUID())).rejects.toBeInstanceOf(NotFoundException);
  });
});

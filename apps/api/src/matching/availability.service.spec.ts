import { randomUUID } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { BadRequestException } from '@nestjs/common';
import { PGlite } from '@electric-sql/pglite';
import { drizzle } from 'drizzle-orm/pglite';
import type { DrizzleDB } from '../database/drizzle.types';
import * as schema from '../database/schema';
import { AvailabilityRepository } from './availability.repository';
import { AvailabilityService } from './availability.service';
import { PresenceService } from './presence.service';
import { DbPresenceStore } from './presence.store';

const MIGRATIONS_DIR = join(__dirname, '../../../../db/migrations');

describe('AvailabilityService (PGlite — tutor availability)', () => {
  let pg: PGlite;
  let availability: AvailabilityService;

  beforeAll(async () => {
    pg = await PGlite.create();
    for (const file of readdirSync(MIGRATIONS_DIR)
      .filter((f) => f.endsWith('.sql'))
      .sort()) {
      await pg.exec(readFileSync(join(MIGRATIONS_DIR, file), 'utf8'));
    }
    const db = drizzle(pg, { schema, casing: 'snake_case' }) as unknown as DrizzleDB;
    availability = new AvailabilityService(
      new AvailabilityRepository(db),
      new PresenceService(new DbPresenceStore(db)),
    );
  });

  afterAll(async () => {
    await pg.close();
  });

  async function rowKinds(tutorId: string): Promise<string[]> {
    const r = await pg.query<{ kind: string }>(
      `select kind from tutor_availability where tutor_id=$1 order by kind`,
      [tutorId],
    );
    return r.rows.map((x) => x.kind);
  }

  it('sets online_now plus slots, then replaces the whole set on the next PUT', async () => {
    const tutorId = randomUUID();
    const view = await availability.setAvailability(tutorId, {
      onlineNow: true,
      slots: [
        { startsAt: '2026-07-01T09:00:00.000Z', endsAt: '2026-07-01T10:00:00.000Z' },
        { startsAt: '2026-07-02T09:00:00.000Z', endsAt: '2026-07-02T10:00:00.000Z' },
      ],
    });

    expect(view.onlineNow).toBe(true);
    expect(view.slots).toHaveLength(2);
    expect(await rowKinds(tutorId)).toEqual(['online_now', 'slot', 'slot']);

    // Replace: go offline with a single slot — the previous rows are gone (PUT semantics).
    const replaced = await availability.setAvailability(tutorId, {
      onlineNow: false,
      slots: [{ startsAt: '2026-07-03T09:00:00.000Z', endsAt: '2026-07-03T10:00:00.000Z' }],
    });
    expect(replaced.onlineNow).toBe(false);
    expect(replaced.slots).toHaveLength(1);
    expect(await rowKinds(tutorId)).toEqual(['slot']);
  });

  it('clears availability when given an empty set', async () => {
    const tutorId = randomUUID();
    await availability.setAvailability(tutorId, { onlineNow: true, slots: [] });
    const cleared = await availability.setAvailability(tutorId, {});
    expect(cleared.onlineNow).toBe(false);
    expect(cleared.slots).toHaveLength(0);
    expect(await rowKinds(tutorId)).toEqual([]);
  });

  it('rejects a slot whose start is not before its end (400)', async () => {
    const tutorId = randomUUID();
    await expect(
      availability.setAvailability(tutorId, {
        slots: [{ startsAt: '2026-07-01T10:00:00.000Z', endsAt: '2026-07-01T09:00:00.000Z' }],
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(await rowKinds(tutorId)).toEqual([]); // nothing persisted
  });

  it('returns the current availability', async () => {
    const tutorId = randomUUID();
    await availability.setAvailability(tutorId, {
      onlineNow: true,
      slots: [{ startsAt: '2026-07-05T09:00:00.000Z', endsAt: '2026-07-05T11:00:00.000Z' }],
    });
    const got = await availability.getAvailability(tutorId);
    expect(got.onlineNow).toBe(true);
    expect(got.slots[0]!.startsAt).toBe('2026-07-05T09:00:00.000Z');
    expect(got.slots[0]!.endsAt).toBe('2026-07-05T11:00:00.000Z');
  });
});

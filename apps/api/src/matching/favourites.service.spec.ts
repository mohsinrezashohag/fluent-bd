import { randomUUID } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { NotFoundException } from '@nestjs/common';
import { PGlite } from '@electric-sql/pglite';
import { drizzle } from 'drizzle-orm/pglite';
import type { DrizzleDB } from '../database/drizzle.types';
import * as schema from '../database/schema';
import { TutorDirectoryService } from '../identity/tutor-directory.service';
import { TutorProfilesRepository } from '../identity/tutor-profiles.repository';
import { FavouritesRepository } from './favourites.repository';
import { FavouritesService } from './favourites.service';
import { PresenceService } from './presence.service';
import { DbPresenceStore } from './presence.store';

const MIGRATIONS_DIR = join(__dirname, '../../../../db/migrations');

describe('FavouritesService (PGlite)', () => {
  let pg: PGlite;
  let favourites: FavouritesService;
  let presence: PresenceService;

  beforeAll(async () => {
    pg = await PGlite.create();
    for (const file of readdirSync(MIGRATIONS_DIR)
      .filter((f) => f.endsWith('.sql'))
      .sort()) {
      await pg.exec(readFileSync(join(MIGRATIONS_DIR, file), 'utf8'));
    }
    const db = drizzle(pg, { schema, casing: 'snake_case' }) as unknown as DrizzleDB;
    presence = new PresenceService(new DbPresenceStore(db));
    favourites = new FavouritesService(
      new FavouritesRepository(db),
      new TutorDirectoryService(new TutorProfilesRepository(db)),
      presence,
    );
  });

  afterAll(async () => {
    await pg.close();
  });

  async function newUser(): Promise<string> {
    return (
      await pg.query<{ id: string }>(`insert into users (phone) values ($1) returning id`, [
        `+8801${Math.floor(100000000 + Math.random() * 800000000)}`,
      ])
    ).rows[0]!.id;
  }
  async function verifiedTutor(): Promise<string> {
    const id = await newUser();
    await pg.query(`insert into tutor_profiles (user_id, status) values ($1,'verified')`, [id]);
    return id;
  }

  it('adds a verified tutor (idempotently) and lists it enriched with presence', async () => {
    const learner = await newUser();
    const tutor = await verifiedTutor();
    await presence.setOnline(tutor, true);

    await favourites.add(learner, tutor);
    await favourites.add(learner, tutor); // idempotent

    const list = await favourites.list(learner);
    expect(list).toHaveLength(1);
    expect(list[0]!.userId).toBe(tutor);
    expect(list[0]!.online).toBe(true);
  });

  it('refuses to favourite a non-verified / unknown tutor (404)', async () => {
    const learner = await newUser();
    const pendingId = await newUser();
    await pg.query(`insert into tutor_profiles (user_id, status) values ($1,'pending')`, [
      pendingId,
    ]);

    await expect(favourites.add(learner, pendingId)).rejects.toBeInstanceOf(NotFoundException);
    await expect(favourites.add(learner, randomUUID())).rejects.toBeInstanceOf(NotFoundException);
  });

  it('removes a favourite', async () => {
    const learner = await newUser();
    const tutor = await verifiedTutor();
    await favourites.add(learner, tutor);
    await favourites.remove(learner, tutor);
    expect(await favourites.list(learner)).toHaveLength(0);
  });
});

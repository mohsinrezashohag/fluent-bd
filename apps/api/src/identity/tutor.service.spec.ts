import { randomUUID } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { BadRequestException, ConflictException, NotFoundException } from '@nestjs/common';
import { PGlite } from '@electric-sql/pglite';
import { drizzle } from 'drizzle-orm/pglite';
import type { DrizzleDB } from '../database/drizzle.types';
import * as schema from '../database/schema';
import { seed } from '../database/seed';
import { CatalogueService } from '../catalogue/catalogue.service';
import type {
  PutObjectInput,
  StorageProvider,
  StoredObject,
} from '../providers/storage/storage-provider.interface';
import { TutorProfilesRepository } from './tutor-profiles.repository';
import { TutorService } from './tutor.service';
import { UsersRepository } from './users.repository';

const MIGRATIONS_DIR = join(__dirname, '../../../../db/migrations');

/** In-memory StorageProvider that records uploads (no filesystem). */
class FakeStorage implements StorageProvider {
  readonly name = 'fake';
  readonly puts: PutObjectInput[] = [];
  put(input: PutObjectInput): Promise<StoredObject> {
    this.puts.push(input);
    const size = typeof input.body === 'string' ? input.body.length : input.body.length;
    return Promise.resolve({
      key: input.key,
      url: `mem://${input.key}`,
      size,
      contentType: input.contentType,
    });
  }
  get(): Promise<Buffer> {
    return Promise.resolve(Buffer.from(''));
  }
  getUrl(key: string): Promise<string> {
    return Promise.resolve(`mem://${key}`);
  }
  delete(): Promise<void> {
    return Promise.resolve();
  }
}

describe('TutorService (PGlite — onboarding)', () => {
  let pg: PGlite;
  let tutors: TutorService;
  let profiles: TutorProfilesRepository;
  let storage: FakeStorage;
  let ielts: string;
  let general: string;
  let accentId: string;

  beforeAll(async () => {
    pg = await PGlite.create();
    for (const file of readdirSync(MIGRATIONS_DIR)
      .filter((f) => f.endsWith('.sql'))
      .sort()) {
      await pg.exec(readFileSync(join(MIGRATIONS_DIR, file), 'utf8'));
    }
    const db = drizzle(pg, { schema, casing: 'snake_case' }) as unknown as DrizzleDB;
    await seed(db); // tracks (ielts/general) + catalogue
    ielts = (await pg.query<{ id: string }>(`select id from tracks where code='ielts' limit 1`))
      .rows[0]!.id;
    general = (await pg.query<{ id: string }>(`select id from tracks where code='general' limit 1`))
      .rows[0]!.id;
    accentId = (
      await pg.query<{ id: string }>(
        `insert into accents (code, label) values ('bd','Bangladeshi') returning id`,
      )
    ).rows[0]!.id;

    storage = new FakeStorage();
    profiles = new TutorProfilesRepository(db);
    tutors = new TutorService(
      db,
      storage,
      profiles,
      new UsersRepository(db),
      new CatalogueService(db),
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
  async function rolesOf(userId: string): Promise<string[]> {
    const r = await pg.query<{ role: string }>(`select role from user_roles where user_id=$1`, [
      userId,
    ]);
    return r.rows.map((x) => x.role);
  }

  it('creates a PENDING profile, uploads the intro video via StorageProvider, and grants the tutor role', async () => {
    const userId = await newUser();
    const video = {
      buffer: Buffer.from('fake-mp4-bytes'),
      mimetype: 'video/mp4',
      originalName: 'intro.mp4',
      size: 14,
    };

    const { profile } = await tutors.apply(
      userId,
      { headline: 'IELTS coach', bio: 'Band 8', accentId },
      video,
    );

    expect(profile.status).toBe('pending');
    expect(profile.headline).toBe('IELTS coach');
    expect(profile.accentId).toBe(accentId);
    expect(profile.introVideoUrl).toBe(`mem://${storage.puts[0]!.key}`);
    expect(storage.puts[0]!.key).toContain(`tutors/${userId}/intro-`);
    expect(await rolesOf(userId)).toContain('tutor');
  });

  it('a pending application is NOT discoverable; verifying it makes it discoverable', async () => {
    const userId = await newUser();
    await tutors.apply(userId, { headline: 'New tutor' });

    expect(await profiles.listVerifiedTutorIds()).not.toContain(userId);

    await pg.query(`update tutor_profiles set status='verified' where user_id=$1`, [userId]);
    expect(await profiles.listVerifiedTutorIds()).toContain(userId);
  });

  it('rejects a second application for the same user (409)', async () => {
    const userId = await newUser();
    await tutors.apply(userId, { headline: 'First' });
    await expect(tutors.apply(userId, { headline: 'Second' })).rejects.toBeInstanceOf(
      ConflictException,
    );
  });

  it('rejects an unknown accent (400)', async () => {
    const userId = await newUser();
    await expect(
      tutors.apply(userId, { headline: 'x', accentId: randomUUID() }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('rejects a non-video intro file (400)', async () => {
    const userId = await newUser();
    await expect(
      tutors.apply(
        userId,
        { headline: 'x' },
        {
          buffer: Buffer.from('pdf'),
          mimetype: 'application/pdf',
          originalName: 'cv.pdf',
          size: 3,
        },
      ),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('selects taught tracks and replaces them on a later update', async () => {
    const userId = await newUser();
    await tutors.apply(userId, { headline: 'Tracks' });

    const first = await tutors.updateProfile(userId, { trackIds: [ielts, general] });
    expect([...first.trackIds].sort()).toEqual([ielts, general].sort());

    const second = await tutors.updateProfile(userId, { trackIds: [ielts] });
    expect(second.trackIds).toEqual([ielts]); // replaced, not appended
  });

  it('rejects selecting an unknown track (400)', async () => {
    const userId = await newUser();
    await tutors.apply(userId, { headline: 'x' });
    await expect(tutors.updateProfile(userId, { trackIds: [randomUUID()] })).rejects.toBeInstanceOf(
      BadRequestException,
    );
  });

  it('404s reading a profile for a user who never applied', async () => {
    await expect(tutors.getProfile(randomUUID())).rejects.toBeInstanceOf(NotFoundException);
  });
});

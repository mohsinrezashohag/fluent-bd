import { randomUUID } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { BadRequestException, ConflictException, NotFoundException } from '@nestjs/common';
import { PGlite } from '@electric-sql/pglite';
import { drizzle } from 'drizzle-orm/pglite';
import type { DrizzleDB } from '../database/drizzle.types';
import * as schema from '../database/schema';
import { TutorDirectoryService } from '../identity/tutor-directory.service';
import { TutorProfilesRepository } from '../identity/tutor-profiles.repository';
import { BookingsRepository } from './bookings.repository';
import { BookingsService } from './bookings.service';

const MIGRATIONS_DIR = join(__dirname, '../../../../db/migrations');
const future = (): string => new Date(Date.now() + 7 * 86_400_000).toISOString();
const past = (): string => new Date(Date.now() - 86_400_000).toISOString();

describe('BookingsService (PGlite)', () => {
  let pg: PGlite;
  let bookings: BookingsService;

  beforeAll(async () => {
    pg = await PGlite.create();
    for (const file of readdirSync(MIGRATIONS_DIR)
      .filter((f) => f.endsWith('.sql'))
      .sort()) {
      await pg.exec(readFileSync(join(MIGRATIONS_DIR, file), 'utf8'));
    }
    const db = drizzle(pg, { schema, casing: 'snake_case' }) as unknown as DrizzleDB;
    bookings = new BookingsService(
      new BookingsRepository(db),
      new TutorDirectoryService(new TutorProfilesRepository(db)),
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

  it('creates a booking with a verified tutor in the future', async () => {
    const learner = await newUser();
    const tutor = await verifiedTutor();
    const booking = await bookings.create(learner, {
      tutorId: tutor,
      scheduledStart: future(),
      durationMin: 30,
    });
    expect(booking.status).toBe('booked');
    expect(booking.tutorUserId).toBe(tutor);
  });

  it('rejects an unverified tutor (404) and a past start (400)', async () => {
    const learner = await newUser();
    await expect(
      bookings.create(learner, {
        tutorId: randomUUID(),
        scheduledStart: future(),
        durationMin: 30,
      }),
    ).rejects.toBeInstanceOf(NotFoundException);

    const tutor = await verifiedTutor();
    await expect(
      bookings.create(learner, { tutorId: tutor, scheduledStart: past(), durationMin: 30 }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('cancels own booking; refuses others; refuses re-cancel', async () => {
    const learner = await newUser();
    const other = await newUser();
    const tutor = await verifiedTutor();
    const booking = await bookings.create(learner, {
      tutorId: tutor,
      scheduledStart: future(),
      durationMin: 60,
    });

    // Another learner cannot cancel it (hidden as 404).
    await expect(bookings.cancel(other, booking.id)).rejects.toBeInstanceOf(NotFoundException);

    const cancelled = await bookings.cancel(learner, booking.id);
    expect(cancelled.status).toBe('cancelled');

    // Re-cancelling is a conflict.
    await expect(bookings.cancel(learner, booking.id)).rejects.toBeInstanceOf(ConflictException);
  });

  it('lists the learner bookings with an optional status filter', async () => {
    const learner = await newUser();
    const tutor = await verifiedTutor();
    const a = await bookings.create(learner, {
      tutorId: tutor,
      scheduledStart: future(),
      durationMin: 30,
    });
    const b = await bookings.create(learner, {
      tutorId: tutor,
      scheduledStart: future(),
      durationMin: 30,
    });
    await bookings.cancel(learner, b.id);

    const all = await bookings.list(learner, undefined, 20, null);
    expect(all.bookings.map((x) => x.id).sort()).toEqual([a.id, b.id].sort());

    const booked = await bookings.list(learner, 'booked', 20, null);
    expect(booked.bookings.map((x) => x.id)).toEqual([a.id]);
  });
});

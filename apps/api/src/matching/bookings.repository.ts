import { Inject, Injectable } from '@nestjs/common';
import { and, desc, eq, isNull, lt, or, type SQL } from 'drizzle-orm';
import { DRIZZLE } from '../database/database.tokens';
import type { DrizzleDB } from '../database/drizzle.types';
import { bookings } from '../database/schema';
import { decodeCursor, encodeCursor } from '../common/cursor';

export type BookingRow = typeof bookings.$inferSelect;
export type BookingStatus = BookingRow['status'];

export interface CreateBookingInput {
  learnerUserId: string;
  tutorUserId: string;
  scheduledStart: Date;
  durationMin: number;
}

export interface BookingPage {
  rows: BookingRow[];
  nextCursor: string | null;
}

/** Data access for `bookings` (matching context). Learner/tutor ids are cross-context (no DB FK; §7). */
@Injectable()
export class BookingsRepository {
  constructor(@Inject(DRIZZLE) private readonly db: DrizzleDB) {}

  async create(input: CreateBookingInput): Promise<BookingRow> {
    const [row] = await this.db
      .insert(bookings)
      .values({
        learnerUserId: input.learnerUserId,
        tutorUserId: input.tutorUserId,
        scheduledStart: input.scheduledStart,
        durationMin: input.durationMin,
        status: 'booked',
      })
      .returning();
    return row!;
  }

  async findById(id: string): Promise<BookingRow | null> {
    const [row] = await this.db
      .select()
      .from(bookings)
      .where(and(eq(bookings.id, id), isNull(bookings.deletedAt)))
      .limit(1);
    return row ?? null;
  }

  async updateStatus(id: string, status: BookingStatus): Promise<BookingRow> {
    const [row] = await this.db
      .update(bookings)
      .set({ status, updatedAt: new Date() })
      .where(eq(bookings.id, id))
      .returning();
    return row!;
  }

  /** The learner's bookings, soonest-scheduled last (newest scheduled first), keyset-paginated. */
  async listByLearner(
    learnerUserId: string,
    status: BookingStatus | undefined,
    limit: number,
    cursor: string | null,
  ): Promise<BookingPage> {
    const conditions: SQL[] = [
      eq(bookings.learnerUserId, learnerUserId),
      isNull(bookings.deletedAt),
    ];
    if (status) conditions.push(eq(bookings.status, status));

    const decoded = cursor ? decodeCursor(cursor, 2) : null;
    if (decoded) {
      const [scheduledStart, id] = decoded;
      const at = new Date(scheduledStart!);
      conditions.push(
        or(
          lt(bookings.scheduledStart, at),
          and(eq(bookings.scheduledStart, at), lt(bookings.id, id!)),
        )!,
      );
    }

    const rows = await this.db
      .select()
      .from(bookings)
      .where(and(...conditions))
      .orderBy(desc(bookings.scheduledStart), desc(bookings.id))
      .limit(limit + 1);

    const hasMore = rows.length > limit;
    const page = hasMore ? rows.slice(0, limit) : rows;
    const last = page.at(-1);
    const nextCursor =
      hasMore && last ? encodeCursor([last.scheduledStart.toISOString(), last.id]) : null;
    return { rows: page, nextCursor };
  }
}

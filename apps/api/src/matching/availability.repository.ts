import { Inject, Injectable } from '@nestjs/common';
import { and, eq, isNull } from 'drizzle-orm';
import { DRIZZLE } from '../database/database.tokens';
import type { DrizzleDB } from '../database/drizzle.types';
import { tutorAvailability } from '../database/schema';

export type AvailabilityRow = typeof tutorAvailability.$inferSelect;

export interface AvailabilitySlot {
  startsAt: Date;
  endsAt: Date;
}

export interface ReplaceAvailabilityInput {
  onlineNow: boolean;
  slots: AvailabilitySlot[];
}

/** Data access for `tutor_availability` (matching context). The tutor id is a cross-context user id
 *  (no DB FK; §7). */
@Injectable()
export class AvailabilityRepository {
  constructor(@Inject(DRIZZLE) private readonly db: DrizzleDB) {}

  /** Replace the tutor's whole availability set atomically (PUT semantics). */
  async replace(tutorId: string, input: ReplaceAvailabilityInput): Promise<void> {
    await this.db.transaction(async (tx) => {
      await tx.delete(tutorAvailability).where(eq(tutorAvailability.tutorId, tutorId));
      const rows: (typeof tutorAvailability.$inferInsert)[] = [];
      if (input.onlineNow) rows.push({ tutorId, kind: 'online_now' });
      for (const slot of input.slots) {
        rows.push({ tutorId, kind: 'slot', startsAt: slot.startsAt, endsAt: slot.endsAt });
      }
      if (rows.length > 0) await tx.insert(tutorAvailability).values(rows);
    });
  }

  async listByTutor(tutorId: string): Promise<AvailabilityRow[]> {
    return this.db
      .select()
      .from(tutorAvailability)
      .where(and(eq(tutorAvailability.tutorId, tutorId), isNull(tutorAvailability.deletedAt)));
  }
}

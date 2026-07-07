import { Inject, Injectable } from '@nestjs/common';
import { and, desc, eq, isNull, lt, or, type SQL } from 'drizzle-orm';
import { DRIZZLE } from '../database/database.tokens';
import type { DrizzleDB, DrizzleTx } from '../database/drizzle.types';
import { sessionParticipants, sessions } from '../database/schema';
import { decodeCursor, encodeCursor } from '../common/cursor';

export type SessionRow = typeof sessions.$inferSelect;
export type SessionStatus = SessionRow['status'];
export type SessionMode = SessionRow['mode'];
export type ParticipantRole = (typeof sessionParticipants.$inferInsert)['role'];

export interface CreateSessionInput {
  learnerUserId: string;
  tutorUserId: string;
  trackId?: string | null;
  mode: SessionMode;
  roomId: string;
  mediaProvider: string;
}

export interface MarkEndedInput {
  status: SessionStatus;
  endedAt: Date;
  durationSec: number;
  recordingUrl: string | null;
}

export interface SessionPage {
  rows: SessionRow[];
  nextCursor: string | null;
}

/** Data access for the sessions context (`sessions`, `session_participants`). User/track ids are
 *  cross-context UUIDs with no DB FK (§7). */
@Injectable()
export class SessionsRepository {
  constructor(@Inject(DRIZZLE) private readonly db: DrizzleDB) {}

  async create(input: CreateSessionInput): Promise<SessionRow> {
    const [row] = await this.db
      .insert(sessions)
      .values({
        type: 'human_1on1',
        trackId: input.trackId ?? null,
        learnerUserId: input.learnerUserId,
        tutorUserId: input.tutorUserId,
        mode: input.mode,
        status: 'active',
        startedAt: new Date(),
        metadata: { roomId: input.roomId, mediaProvider: input.mediaProvider },
      })
      .returning();
    return row!;
  }

  async addParticipants(
    sessionId: string,
    participants: ReadonlyArray<{ userId: string; role: ParticipantRole }>,
  ): Promise<void> {
    await this.db
      .insert(sessionParticipants)
      .values(participants.map((p) => ({ sessionId, userId: p.userId, role: p.role })))
      .onConflictDoNothing({
        target: [sessionParticipants.sessionId, sessionParticipants.userId],
      });
  }

  async findById(id: string): Promise<SessionRow | null> {
    const [row] = await this.db
      .select()
      .from(sessions)
      .where(and(eq(sessions.id, id), isNull(sessions.deletedAt)))
      .limit(1);
    return row ?? null;
  }

  async isParticipant(sessionId: string, userId: string): Promise<boolean> {
    const [row] = await this.db
      .select({ id: sessionParticipants.id })
      .from(sessionParticipants)
      .where(
        and(eq(sessionParticipants.sessionId, sessionId), eq(sessionParticipants.userId, userId)),
      )
      .limit(1);
    return row !== undefined;
  }

  /** Mark a session ended within a caller's transaction — so the state change commits atomically with
   *  the ledger post (charged path) or the outbox emit (uncharged/failed paths). */
  async markEndedWithinTx(tx: DrizzleTx, id: string, input: MarkEndedInput): Promise<SessionRow> {
    const [row] = await tx
      .update(sessions)
      .set({
        status: input.status,
        endedAt: input.endedAt,
        durationSec: input.durationSec,
        recordingUrl: input.recordingUrl,
        updatedAt: new Date(),
      })
      .where(eq(sessions.id, id))
      .returning();
    return row!;
  }

  /** Sessions the user took part in (as learner or tutor), newest first, keyset-paginated. */
  async listByUser(userId: string, limit: number, cursor: string | null): Promise<SessionPage> {
    const conditions: SQL[] = [
      or(eq(sessions.learnerUserId, userId), eq(sessions.tutorUserId, userId))!,
      isNull(sessions.deletedAt),
    ];
    const decoded = cursor ? decodeCursor(cursor, 2) : null;
    if (decoded) {
      const [createdAt, id] = decoded;
      const at = new Date(createdAt!);
      conditions.push(
        or(lt(sessions.createdAt, at), and(eq(sessions.createdAt, at), lt(sessions.id, id!)))!,
      );
    }

    const rows = await this.db
      .select()
      .from(sessions)
      .where(and(...conditions))
      .orderBy(desc(sessions.createdAt), desc(sessions.id))
      .limit(limit + 1);

    const hasMore = rows.length > limit;
    const page = hasMore ? rows.slice(0, limit) : rows;
    const last = page.at(-1);
    const nextCursor =
      hasMore && last ? encodeCursor([last.createdAt.toISOString(), last.id]) : null;
    return { rows: page, nextCursor };
  }
}

import { Inject, Injectable } from '@nestjs/common';
import { type SQL, and, desc, eq, isNull, lt, or } from 'drizzle-orm';
import { encodeCursor, decodeCursor } from '../common/cursor';
import { DRIZZLE } from '../database/database.tokens';
import type { DrizzleDB, DrizzleTx } from '../database/drizzle.types';
import { reports } from '../database/schema';
import { REPORT_STATUS } from './moderation.constants';

export type ReportRow = typeof reports.$inferSelect;

export interface CreateReportInput {
  reporterUserId: string;
  targetType: string;
  targetId: string;
  reason: string;
}

export interface ReportPage {
  rows: ReportRow[];
  nextCursor: string | null;
}

export interface ResolveReportInput {
  status: string;
  handledBy: string;
  metadata: Record<string, unknown>;
}

/** Data access for `reports` (moderation context, §7). Reporter/handler ids are cross-context UUIDs. */
@Injectable()
export class ReportsRepository {
  constructor(@Inject(DRIZZLE) private readonly db: DrizzleDB) {}

  async create(input: CreateReportInput): Promise<ReportRow> {
    const [row] = await this.db
      .insert(reports)
      .values({
        reporterUserId: input.reporterUserId,
        targetType: input.targetType,
        targetId: input.targetId,
        reason: input.reason,
        status: REPORT_STATUS.OPEN,
      })
      .returning();
    return row!;
  }

  async findById(id: string): Promise<ReportRow | null> {
    const [row] = await this.db
      .select()
      .from(reports)
      .where(and(eq(reports.id, id), isNull(reports.deletedAt)))
      .limit(1);
    return row ?? null;
  }

  /** Cursor-paginated reports, newest first, optionally filtered by status (CLAUDE.md §9). */
  async listByStatus(
    status: string | null,
    limit: number,
    cursor: string | null,
  ): Promise<ReportPage> {
    const conditions: SQL[] = [isNull(reports.deletedAt)];
    if (status) conditions.push(eq(reports.status, status as ReportRow['status']));

    const decoded = cursor ? decodeCursor(cursor, 2) : null;
    if (decoded) {
      const [createdAt, id] = decoded;
      const at = new Date(createdAt!);
      conditions.push(
        or(lt(reports.createdAt, at), and(eq(reports.createdAt, at), lt(reports.id, id!)))!,
      );
    }

    const rows = await this.db
      .select()
      .from(reports)
      .where(and(...conditions))
      .orderBy(desc(reports.createdAt), desc(reports.id))
      .limit(limit + 1);

    const hasMore = rows.length > limit;
    const page = hasMore ? rows.slice(0, limit) : rows;
    const last = page.at(-1);
    const nextCursor =
      hasMore && last ? encodeCursor([last.createdAt.toISOString(), last.id]) : null;
    return { rows: page, nextCursor };
  }

  /** Conditional resolve: only transitions an OPEN report (anti-replay / race-safe). Returns the
   *  updated row, or null if it was already resolved (or lost a concurrent resolve). */
  async resolveWithinTx(
    tx: DrizzleTx,
    id: string,
    input: ResolveReportInput,
  ): Promise<ReportRow | null> {
    const [row] = await tx
      .update(reports)
      .set({
        status: input.status as ReportRow['status'],
        handledBy: input.handledBy,
        handledAt: new Date(),
        metadata: input.metadata,
        updatedAt: new Date(),
      })
      .where(
        and(eq(reports.id, id), eq(reports.status, REPORT_STATUS.OPEN), isNull(reports.deletedAt)),
      )
      .returning();
    return row ?? null;
  }
}

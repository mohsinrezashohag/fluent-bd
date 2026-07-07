import { Inject, Injectable } from '@nestjs/common';
import { type SQL, and, desc, eq, isNull, lt, or } from 'drizzle-orm';
import { decodeCursor, encodeCursor } from '../common/cursor';
import { DRIZZLE } from '../database/database.tokens';
import type { DrizzleDB } from '../database/drizzle.types';
import { auditLogs } from '../database/schema';

type AuditLogRow = typeof auditLogs.$inferSelect;

export interface AuditLogView {
  id: string;
  actorUserId: string | null;
  action: string;
  targetType: string;
  targetId: string | null;
  before: Record<string, unknown>;
  after: Record<string, unknown>;
  ip: string | null;
  createdAt: string;
}

export interface AuditLogFilter {
  actorUserId?: string | null;
  targetType?: string | null;
  targetId?: string | null;
  action?: string | null;
}

export interface AuditLogPage {
  entries: AuditLogView[];
  nextCursor: string | null;
}

/**
 * Read model over the append-only `audit_logs` (platform context, §7/§10; TD §2.10). The write side
 * (AuditLogService) never reads back; this service is the platform's public read interface so the
 * back-office can show "what staff did" without any context touching `audit_logs` directly. Newest
 * first, cursor-paginated, optionally filtered by actor / target / action.
 */
@Injectable()
export class AuditLogQueryService {
  constructor(@Inject(DRIZZLE) private readonly db: DrizzleDB) {}

  async list(filter: AuditLogFilter, limit: number, cursor: string | null): Promise<AuditLogPage> {
    const conditions: SQL[] = [isNull(auditLogs.deletedAt)];
    if (filter.actorUserId) conditions.push(eq(auditLogs.actorUserId, filter.actorUserId));
    if (filter.targetType) conditions.push(eq(auditLogs.targetType, filter.targetType));
    if (filter.targetId) conditions.push(eq(auditLogs.targetId, filter.targetId));
    if (filter.action) conditions.push(eq(auditLogs.action, filter.action));

    const decoded = cursor ? decodeCursor(cursor, 2) : null;
    if (decoded) {
      const [createdAt, id] = decoded;
      const at = new Date(createdAt!);
      conditions.push(
        or(lt(auditLogs.createdAt, at), and(eq(auditLogs.createdAt, at), lt(auditLogs.id, id!)))!,
      );
    }

    const rows = await this.db
      .select()
      .from(auditLogs)
      .where(and(...conditions))
      .orderBy(desc(auditLogs.createdAt), desc(auditLogs.id))
      .limit(limit + 1);

    const hasMore = rows.length > limit;
    const page = hasMore ? rows.slice(0, limit) : rows;
    const last = page.at(-1);
    const nextCursor =
      hasMore && last ? encodeCursor([last.createdAt.toISOString(), last.id]) : null;
    return { entries: page.map(toView), nextCursor };
  }
}

function toView(row: AuditLogRow): AuditLogView {
  return {
    id: row.id,
    actorUserId: row.actorUserId,
    action: row.action,
    targetType: row.targetType,
    targetId: row.targetId,
    before: (row.before ?? {}) as Record<string, unknown>,
    after: (row.after ?? {}) as Record<string, unknown>,
    ip: row.ip,
    createdAt: row.createdAt.toISOString(),
  };
}

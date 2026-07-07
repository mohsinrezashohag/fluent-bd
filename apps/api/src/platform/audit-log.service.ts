import { Inject, Injectable } from '@nestjs/common';
import { DRIZZLE } from '../database/database.tokens';
import type { DrizzleDB, DrizzleTx } from '../database/drizzle.types';
import { auditLogs } from '../database/schema';

export interface AuditEntry {
  actorUserId?: string | null;
  action: string;
  targetType: string;
  targetId?: string | null;
  before?: Record<string, unknown>;
  after?: Record<string, unknown>;
  ip?: string | null;
}

/**
 * Append-only audit trail for privileged/admin actions (CLAUDE.md §10; TD §2.10). Platform context's
 * public interface — other contexts record audit entries through this service rather than touching
 * `audit_logs` directly (§7). `recordWithinTx` lets a caller make the audit write atomic with the
 * state change it describes.
 */
@Injectable()
export class AuditLogService {
  constructor(@Inject(DRIZZLE) private readonly db: DrizzleDB) {}

  async record(entry: AuditEntry): Promise<void> {
    await this.db.transaction((tx) => this.recordWithinTx(tx, entry));
  }

  async recordWithinTx(tx: DrizzleTx, entry: AuditEntry): Promise<void> {
    await tx.insert(auditLogs).values({
      actorUserId: entry.actorUserId ?? null,
      action: entry.action,
      targetType: entry.targetType,
      targetId: entry.targetId ?? null,
      before: entry.before ?? {},
      after: entry.after ?? {},
      ip: entry.ip ?? null,
    });
  }
}

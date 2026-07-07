import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { DRIZZLE } from '../database/database.tokens';
import type { DrizzleDB } from '../database/drizzle.types';
import { AuditLogService } from '../platform/audit-log.service';
import type { CreateReportDto } from './dto/create-report.dto';
import type { ResolveReportDto } from './dto/resolve-report.dto';
import {
  AUDIT_ACTION_REPORT_RESOLVED,
  REPORT_STATUS,
  REPORT_TARGET_TYPE,
  REPORT_TARGET_TYPES,
} from './moderation.constants';
import { ReportsRepository, type ReportRow } from './reports.repository';

export interface ReportView {
  id: string;
  reporterUserId: string;
  targetType: string;
  targetId: string;
  reason: string;
  status: string;
  handledBy: string | null;
  handledAt: string | null;
  createdAt: string;
}

export interface ReportListResult {
  reports: ReportView[];
  nextCursor: string | null;
}

/**
 * Moderation reports (platform/admin, TD §2.6). Any authenticated user flags a polymorphic target;
 * staff list and resolve open reports. The target is validated STRUCTURALLY only — existence is not
 * checked across context boundaries (§7 / TD §0.5). Resolving writes the staff decision to the
 * append-only `audit_logs` through the platform AuditLogService, atomically with the status change (§10).
 */
@Injectable()
export class ReportsService {
  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly reports: ReportsRepository,
    private readonly auditLog: AuditLogService,
  ) {}

  /** File a report. Any authenticated user; anti-self-report on a `user` target. */
  async create(reporterUserId: string, dto: CreateReportDto): Promise<ReportView> {
    if (!REPORT_TARGET_TYPES.includes(dto.targetType)) {
      throw new BadRequestException({
        code: 'invalid_target_type',
        message: 'Unknown report target type.',
      });
    }
    if (dto.targetType === REPORT_TARGET_TYPE.USER && dto.targetId === reporterUserId) {
      throw new BadRequestException({
        code: 'cannot_report_self',
        message: 'You cannot report yourself.',
      });
    }

    const row = await this.reports.create({
      reporterUserId,
      targetType: dto.targetType,
      targetId: dto.targetId,
      reason: dto.reason,
    });
    return toView(row);
  }

  /** Staff queue, newest first, optionally filtered by status (CLAUDE.md §9). */
  async listForStaff(
    status: string | null,
    limit: number,
    cursor: string | null,
  ): Promise<ReportListResult> {
    if (status && !isReportStatus(status)) {
      throw new BadRequestException({
        code: 'invalid_status',
        message: 'Unknown report status filter.',
      });
    }
    const page = await this.reports.listByStatus(status, limit, cursor);
    return { reports: page.rows.map(toView), nextCursor: page.nextCursor };
  }

  /** Staff resolution: action or dismiss an open report, recording the decision + note to the audit log. */
  async resolve(
    staffUserId: string,
    reportId: string,
    dto: ResolveReportDto,
    ip: string | null,
  ): Promise<ReportView> {
    const report = await this.reports.findById(reportId);
    if (!report) {
      throw new NotFoundException({ code: 'report_not_found', message: 'Report not found.' });
    }
    if (report.status !== REPORT_STATUS.OPEN) {
      throw new ConflictException({
        code: 'report_already_resolved',
        message: 'This report has already been resolved.',
      });
    }

    const metadata = {
      ...(report.metadata as Record<string, unknown>),
      resolution: dto.action,
      resolution_note: dto.note,
    };

    return this.db.transaction(async (tx) => {
      const updated = await this.reports.resolveWithinTx(tx, reportId, {
        status: dto.action,
        handledBy: staffUserId,
        metadata,
      });
      if (!updated) {
        // Lost the race to a concurrent resolve.
        throw new ConflictException({
          code: 'report_already_resolved',
          message: 'This report has already been resolved.',
        });
      }

      await this.auditLog.recordWithinTx(tx, {
        actorUserId: staffUserId,
        action: AUDIT_ACTION_REPORT_RESOLVED,
        targetType: 'report',
        targetId: reportId,
        before: { status: REPORT_STATUS.OPEN },
        after: { status: dto.action, note: dto.note },
        ip,
      });
      return toView(updated);
    });
  }
}

function isReportStatus(value: string): boolean {
  return (Object.values(REPORT_STATUS) as string[]).includes(value);
}

function toView(row: ReportRow): ReportView {
  return {
    id: row.id,
    reporterUserId: row.reporterUserId,
    targetType: row.targetType,
    targetId: row.targetId,
    reason: row.reason,
    status: row.status,
    handledBy: row.handledBy,
    handledAt: row.handledAt ? row.handledAt.toISOString() : null,
    createdAt: row.createdAt.toISOString(),
  };
}

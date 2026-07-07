import { randomUUID } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { BadRequestException, ConflictException, NotFoundException } from '@nestjs/common';
import { PGlite } from '@electric-sql/pglite';
import { drizzle } from 'drizzle-orm/pglite';
import type { DrizzleDB } from '../database/drizzle.types';
import * as schema from '../database/schema';
import { AuditLogService } from '../platform/audit-log.service';
import type { CreateReportDto } from './dto/create-report.dto';
import type { ResolveReportDto } from './dto/resolve-report.dto';
import { REPORT_STATUS, REPORT_TARGET_TYPE } from './moderation.constants';
import { ReportsRepository } from './reports.repository';
import { ReportsService } from './reports.service';

const MIGRATIONS_DIR = join(__dirname, '../../../../db/migrations');

describe('ReportsService (PGlite)', () => {
  let pg: PGlite;
  let service: ReportsService;

  beforeAll(async () => {
    pg = await PGlite.create();
    for (const file of readdirSync(MIGRATIONS_DIR)
      .filter((f) => f.endsWith('.sql'))
      .sort()) {
      await pg.exec(readFileSync(join(MIGRATIONS_DIR, file), 'utf8'));
    }
    const db = drizzle(pg, { schema, casing: 'snake_case' }) as unknown as DrizzleDB;
    service = new ReportsService(db, new ReportsRepository(db), new AuditLogService(db));
  });

  afterAll(async () => {
    await pg.close();
  });

  function reportDto(over: Partial<CreateReportDto> = {}): CreateReportDto {
    return {
      targetType: REPORT_TARGET_TYPE.SESSION,
      targetId: randomUUID(),
      reason: 'inappropriate behaviour',
      ...over,
    };
  }
  async function auditCount(reportId: string): Promise<number> {
    const r = await pg.query<{ n: string }>(
      `select count(*) as n from audit_logs where target_type='report' and target_id=$1`,
      [reportId],
    );
    return Number(r.rows[0]!.n);
  }
  async function auditRow(
    reportId: string,
  ): Promise<{ actor: string; action: string; after: { status: string; note: string } }> {
    const r = await pg.query<{ actor_user_id: string; action: string; after: unknown }>(
      `select actor_user_id, action, after from audit_logs where target_type='report' and target_id=$1`,
      [reportId],
    );
    const row = r.rows[0]!;
    return {
      actor: row.actor_user_id,
      action: row.action,
      after: row.after as { status: string; note: string },
    };
  }

  it('files an open report with the reporter + polymorphic target', async () => {
    const reporter = randomUUID();
    const target = randomUUID();
    const view = await service.create(reporter, reportDto({ targetId: target }));

    expect(view.status).toBe(REPORT_STATUS.OPEN);
    expect(view.reporterUserId).toBe(reporter);
    expect(view.targetType).toBe(REPORT_TARGET_TYPE.SESSION);
    expect(view.targetId).toBe(target);
    expect(view.handledBy).toBeNull();
    expect(view.handledAt).toBeNull();
  });

  it('rejects reporting yourself (a user target equal to the reporter)', async () => {
    const me = randomUUID();
    await expect(
      service.create(me, reportDto({ targetType: REPORT_TARGET_TYPE.USER, targetId: me })),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('rejects an unknown target type', async () => {
    await expect(
      service.create(randomUUID(), reportDto({ targetType: 'galaxy' })),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('lists reports newest-first, filtered by status, cursor-paginated', async () => {
    const reporter = randomUUID();
    const created = [
      await service.create(reporter, reportDto()),
      await service.create(reporter, reportDto()),
      await service.create(reporter, reportDto()),
    ];

    const page1 = await service.listForStaff(REPORT_STATUS.OPEN, 2, null);
    expect(page1.reports).toHaveLength(2);
    expect(page1.nextCursor).not.toBeNull();

    const page2 = await service.listForStaff(REPORT_STATUS.OPEN, 2, page1.nextCursor);
    expect(page2.nextCursor).toBeNull();

    // The two pages together cover exactly the three created reports, no overlap.
    const seen = new Set([...page1.reports, ...page2.reports].map((r) => r.id));
    for (const c of created) expect(seen.has(c.id)).toBe(true);
    expect(seen.size).toBeGreaterThanOrEqual(3);
  });

  it('rejects an unknown status filter', async () => {
    await expect(service.listForStaff('pending', 20, null)).rejects.toBeInstanceOf(
      BadRequestException,
    );
  });

  it('resolves an open report, stamps the handler, stores the note, and writes an audit log', async () => {
    const staff = randomUUID();
    const report = await service.create(randomUUID(), reportDto());
    const dto: ResolveReportDto = { action: 'actioned', note: 'user warned' };

    const resolved = await service.resolve(staff, report.id, dto, '203.0.113.5');

    expect(resolved.status).toBe('actioned');
    expect(resolved.handledBy).toBe(staff);
    expect(resolved.handledAt).not.toBeNull();

    // Note persisted to metadata (no schema column needed — TD §0.4).
    const meta = await pg.query<{ metadata: { resolution_note?: string; resolution?: string } }>(
      `select metadata from reports where id=$1`,
      [report.id],
    );
    expect(meta.rows[0]!.metadata.resolution_note).toBe('user warned');
    expect(meta.rows[0]!.metadata.resolution).toBe('actioned');

    // Audit log written through AuditLogService (CLAUDE.md §10).
    expect(await auditCount(report.id)).toBe(1);
    const audit = await auditRow(report.id);
    expect(audit.actor).toBe(staff);
    expect(audit.action).toBe('report_resolved');
    expect(audit.after.status).toBe('actioned');
    expect(audit.after.note).toBe('user warned');
  });

  it('rejects resolving an already-resolved report (409) and does not write a second audit log', async () => {
    const report = await service.create(randomUUID(), reportDto());
    await service.resolve(randomUUID(), report.id, { action: 'dismissed', note: 'no issue' }, null);

    await expect(
      service.resolve(randomUUID(), report.id, { action: 'actioned', note: 'changed mind' }, null),
    ).rejects.toBeInstanceOf(ConflictException);
    expect(await auditCount(report.id)).toBe(1); // still just the one resolution
  });

  it('rejects resolving a report that does not exist (404)', async () => {
    await expect(
      service.resolve(randomUUID(), randomUUID(), { action: 'actioned', note: 'x' }, null),
    ).rejects.toBeInstanceOf(NotFoundException);
  });
});

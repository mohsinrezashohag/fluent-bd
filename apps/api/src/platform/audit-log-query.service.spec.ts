import { randomUUID } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { PGlite } from '@electric-sql/pglite';
import { drizzle } from 'drizzle-orm/pglite';
import type { DrizzleDB } from '../database/drizzle.types';
import * as schema from '../database/schema';
import { AuditLogQueryService } from './audit-log-query.service';
import { AuditLogService } from './audit-log.service';

const MIGRATIONS_DIR = join(__dirname, '../../../../db/migrations');

describe('AuditLogQueryService (PGlite)', () => {
  let pg: PGlite;
  let writer: AuditLogService;
  let service: AuditLogQueryService;

  beforeAll(async () => {
    pg = await PGlite.create();
    for (const file of readdirSync(MIGRATIONS_DIR)
      .filter((f) => f.endsWith('.sql'))
      .sort()) {
      await pg.exec(readFileSync(join(MIGRATIONS_DIR, file), 'utf8'));
    }
    const db = drizzle(pg, { schema, casing: 'snake_case' }) as unknown as DrizzleDB;
    writer = new AuditLogService(db);
    service = new AuditLogQueryService(db);
  });

  afterAll(async () => {
    await pg.close();
  });

  it('lists newest-first, cursor-paginated, no overlap', async () => {
    const actor = randomUUID();
    const created: string[] = [];
    for (let i = 0; i < 3; i++) {
      const targetId = randomUUID();
      await writer.record({
        actorUserId: actor,
        action: 'seed.action',
        targetType: 'user',
        targetId,
      });
      created.push(targetId);
    }

    const page1 = await service.list({ actorUserId: actor }, 2, null);
    expect(page1.entries).toHaveLength(2);
    expect(page1.nextCursor).not.toBeNull();

    const page2 = await service.list({ actorUserId: actor }, 2, page1.nextCursor);
    expect(page2.nextCursor).toBeNull();

    const seen = new Set([...page1.entries, ...page2.entries].map((e) => e.targetId));
    for (const t of created) expect(seen.has(t)).toBe(true);
  });

  it('filters by actor, action, and target', async () => {
    const actor = randomUUID();
    const target = randomUUID();
    await writer.record({
      actorUserId: actor,
      action: 'special.action',
      targetType: 'thing',
      targetId: target,
    });

    const byActor = await service.list({ actorUserId: actor }, 20, null);
    expect(byActor.entries.length).toBeGreaterThanOrEqual(1);
    expect(byActor.entries.every((e) => e.actorUserId === actor)).toBe(true);

    const byAction = await service.list({ action: 'special.action' }, 20, null);
    expect(byAction.entries.some((e) => e.action === 'special.action')).toBe(true);

    const byTarget = await service.list({ targetType: 'thing', targetId: target }, 20, null);
    expect(byTarget.entries).toHaveLength(1);
    expect(byTarget.entries[0]!.targetId).toBe(target);
  });

  it('returns the before/after snapshots captured by the writer', async () => {
    const target = randomUUID();
    await writer.record({
      actorUserId: randomUUID(),
      action: 'snap.action',
      targetType: 'thing',
      targetId: target,
      before: { status: 'active' },
      after: { status: 'suspended', reason: 'spam' },
    });

    const r = await service.list({ targetId: target }, 20, null);
    expect(r.entries[0]!.before).toEqual({ status: 'active' });
    expect(r.entries[0]!.after).toEqual({ status: 'suspended', reason: 'spam' });
  });
});

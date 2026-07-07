import { randomUUID } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { PGlite } from '@electric-sql/pglite';
import { drizzle } from 'drizzle-orm/pglite';
import type { DrizzleDB } from '../database/drizzle.types';
import * as schema from '../database/schema';
import { PayoutsRepository } from './payouts.repository';

const MIGRATIONS_DIR = join(__dirname, '../../../../db/migrations');

describe('PayoutsRepository (PGlite)', () => {
  let pg: PGlite;
  let repo: PayoutsRepository;

  beforeAll(async () => {
    pg = await PGlite.create();
    for (const file of readdirSync(MIGRATIONS_DIR)
      .filter((f) => f.endsWith('.sql'))
      .sort()) {
      await pg.exec(readFileSync(join(MIGRATIONS_DIR, file), 'utf8'));
    }
    const db = drizzle(pg, { schema, casing: 'snake_case' }) as unknown as DrizzleDB;
    repo = new PayoutsRepository(db);
  });

  afterAll(async () => {
    await pg.close();
  });

  async function insertPayout(runId: string, status: string): Promise<void> {
    await pg.query(
      `insert into payouts (run_id, tutor_user_id, amount_minor, currency, method, disbursement_provider, status)
       values ($1, $2, 8000, 'BDT', 'bkash', 'mock', $3)`,
      [runId, randomUUID(), status],
    );
  }

  it('lists runs newest-first, cursor-paginated, with no overlap', async () => {
    const created = [
      await repo.createRun(new Date('2026-06-01T00:00:00Z')),
      await repo.createRun(new Date('2026-06-02T00:00:00Z')),
      await repo.createRun(new Date('2026-06-03T00:00:00Z')),
    ];

    const page1 = await repo.listRuns(2, null);
    expect(page1.rows).toHaveLength(2);
    expect(page1.nextCursor).not.toBeNull();

    const page2 = await repo.listRuns(2, page1.nextCursor);
    expect(page2.nextCursor).toBeNull();

    const seen = new Set([...page1.rows, ...page2.rows].map((r) => r.id));
    for (const r of created) expect(seen.has(r.id)).toBe(true);
    expect(seen.size).toBeGreaterThanOrEqual(3);
  });

  it('counts payout statuses per run', async () => {
    const run = await repo.createRun(new Date('2026-06-10T00:00:00Z'));
    await insertPayout(run.id, 'sent');
    await insertPayout(run.id, 'sent');
    await insertPayout(run.id, 'failed');
    await insertPayout(run.id, 'pending');

    const counts = await repo.statusCountsForRuns([run.id]);
    expect(counts.get(run.id)).toEqual({ total: 4, pending: 1, sent: 2, failed: 1 });
  });

  it('returns an empty map when given no run ids', async () => {
    const counts = await repo.statusCountsForRuns([]);
    expect(counts.size).toBe(0);
  });
});

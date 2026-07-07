import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { PGlite } from '@electric-sql/pglite';
import { drizzle } from 'drizzle-orm/pglite';
import type { NodePgDatabase } from 'drizzle-orm/node-postgres';
import * as schema from './schema';
import { seed } from './seed';

/**
 * Proves the seed is idempotent: apply every migration to an in-process Postgres (PGlite), run the
 * seed twice, and assert the row counts are stable (and match the expected baseline). No Docker / no
 * external DB needed.
 */
const MIGRATIONS_DIR = join(__dirname, '../../../../db/migrations');

const EXPECTED_COUNTS: Record<string, number> = {
  ledger_accounts: 6,
  markets: 1,
  languages: 2,
  tracks: 2,
  skill_levels: 6,
  payment_methods: 4,
  products: 2,
};

describe('db seed (idempotent)', () => {
  let pg: PGlite;
  let db: NodePgDatabase<typeof schema>;

  beforeAll(async () => {
    pg = await PGlite.create();
    const migrations = readdirSync(MIGRATIONS_DIR)
      .filter((f) => f.endsWith('.sql'))
      .sort();
    for (const file of migrations) {
      await pg.exec(readFileSync(join(MIGRATIONS_DIR, file), 'utf8'));
    }
    // Same query-builder API as node-postgres at runtime; cast bridges the driver type only.
    db = drizzle(pg, { schema, casing: 'snake_case' }) as unknown as NodePgDatabase<typeof schema>;
  });

  afterAll(async () => {
    await pg.close();
  });

  async function rowCounts(): Promise<Record<string, number>> {
    const counts: Record<string, number> = {};
    for (const table of Object.keys(EXPECTED_COUNTS)) {
      const result = await pg.query<{ n: number }>(`select count(*)::int as n from ${table}`);
      counts[table] = result.rows[0]?.n ?? -1;
    }
    return counts;
  }

  it('inserts the expected baseline rows on first run', async () => {
    await seed(db);
    expect(await rowCounts()).toEqual(EXPECTED_COUNTS);
  });

  it('does not duplicate rows on a second run (idempotent)', async () => {
    const before = await rowCounts();
    await seed(db);
    const after = await rowCounts();
    expect(after).toEqual(before);
    expect(after).toEqual(EXPECTED_COUNTS);
  });

  it('keeps a single row per natural key (ledger account codes are unique)', async () => {
    const codes = await pg.query<{ code: string }>(
      `select code from ledger_accounts order by code`,
    );
    expect(codes.rows.map((r) => r.code)).toEqual([
      'gateway_clearing',
      'platform_revenue',
      'promo',
      'tax_payable',
      'tutor_payable',
      'user_wallet',
    ]);
  });
});

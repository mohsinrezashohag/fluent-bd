import { randomUUID } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { PGlite } from '@electric-sql/pglite';
import { drizzle } from 'drizzle-orm/pglite';
import type { DrizzleDB } from '../database/drizzle.types';
import * as schema from '../database/schema';
import { PayoutEarningsRepository } from './payout-earnings.repository';
import { PayoutsRepository } from './payouts.repository';

const MIGRATIONS_DIR = join(__dirname, '../../../../db/migrations');

describe('Tutor-facing payout reads (PGlite)', () => {
  let pg: PGlite;
  let earnings: PayoutEarningsRepository;
  let payouts: PayoutsRepository;

  beforeAll(async () => {
    pg = await PGlite.create();
    for (const file of readdirSync(MIGRATIONS_DIR)
      .filter((f) => f.endsWith('.sql'))
      .sort()) {
      await pg.exec(readFileSync(join(MIGRATIONS_DIR, file), 'utf8'));
    }
    const db = drizzle(pg, { schema, casing: 'snake_case' }) as unknown as DrizzleDB;
    earnings = new PayoutEarningsRepository(db);
    payouts = new PayoutsRepository(db);
  });

  afterAll(async () => {
    await pg.close();
  });

  async function insertEarning(tutorUserId: string, status: string, net: number): Promise<void> {
    await pg.query(
      `insert into tutor_earnings (tutor_user_id, session_id, minutes, rate_minor, gross_minor, fee_minor, net_minor, currency, status)
       values ($1, $2, 30, 1000, 30000, 6000, $3, 'BDT', $4)`,
      [tutorUserId, randomUUID(), net, status],
    );
  }

  it('lists a tutor own earnings newest-first, cursor-paginated, with a status filter', async () => {
    const tutor = randomUUID();
    await insertEarning(tutor, 'accrued', 24000);
    await insertEarning(tutor, 'accrued', 24000);
    await insertEarning(tutor, 'paid', 24000);

    const page1 = await earnings.listByTutor(tutor, null, 2, null);
    expect(page1.rows).toHaveLength(2);
    expect(page1.nextCursor).not.toBeNull();
    const page2 = await earnings.listByTutor(tutor, null, 2, page1.nextCursor);
    expect(page2.nextCursor).toBeNull();
    expect([...page1.rows, ...page2.rows]).toHaveLength(3);

    const accruedOnly = await earnings.listByTutor(tutor, 'accrued', 20, null);
    expect(accruedOnly.rows).toHaveLength(2);
    expect(accruedOnly.rows.every((e) => e.status === 'accrued')).toBe(true);
  });

  it('summarises net totals by status for a tutor', async () => {
    const tutor = randomUUID();
    await insertEarning(tutor, 'accrued', 24000);
    await insertEarning(tutor, 'accrued', 16000);
    await insertEarning(tutor, 'paid', 24000);
    await insertEarning(tutor, 'held', 8000);

    const s = await earnings.summaryByTutor(tutor);
    expect(s.accruedNetMinor).toBe(40000);
    expect(s.paidNetMinor).toBe(24000);
    expect(s.heldNetMinor).toBe(8000);
    expect(s.currency).toBe('BDT');
  });

  it('lists a tutor own payouts, owner-scoped, cursor-paginated', async () => {
    const run = await payouts.createRun(new Date('2026-07-01T00:00:00Z'));
    const tutorA = randomUUID();
    const tutorB = randomUUID();
    const mkPayout = (tutorUserId: string) =>
      pg.query(
        `insert into payouts (run_id, tutor_user_id, amount_minor, currency, method, disbursement_provider, status)
         values ($1, $2, 24000, 'BDT', 'bkash', 'mock', 'sent')`,
        [run.id, tutorUserId],
      );
    await mkPayout(tutorA);
    await mkPayout(tutorA);
    await mkPayout(tutorB);

    const a = await payouts.listByTutor(tutorA, 20, null);
    expect(a.rows).toHaveLength(2);
    expect(a.rows.every((p) => p.tutorUserId === tutorA)).toBe(true);

    const b = await payouts.listByTutor(tutorB, 20, null);
    expect(b.rows).toHaveLength(1);
  });
});

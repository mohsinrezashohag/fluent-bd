import { randomUUID } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { PGlite } from '@electric-sql/pglite';
import { drizzle } from 'drizzle-orm/pglite';
import type { DrizzleDB } from '../database/drizzle.types';
import * as schema from '../database/schema';
import { FinanceRepository } from './finance.repository';
import { MetricsRepository } from './metrics.repository';
import { ReportingService } from './reporting.service';

const MIGRATIONS_DIR = join(__dirname, '../../../../db/migrations');

describe('ReportingService — metrics (PGlite)', () => {
  let pg: PGlite;
  let service: ReportingService;
  const accountIds = new Map<string, string>();

  const at = (day: string): Date => new Date(`${day}T10:00:00.000Z`);

  async function makeVerifiedTutor(verified: boolean): Promise<string> {
    const u = await pg.query<{ id: string }>(`insert into users (phone) values ($1) returning id`, [
      `+88017${Math.floor(Math.random() * 1e8)}`,
    ]);
    const id = u.rows[0]!.id;
    await pg.query(`insert into tutor_profiles (user_id, status) values ($1,$2)`, [
      id,
      verified ? 'verified' : 'pending',
    ]);
    return id;
  }
  async function completedLesson(learner: string, tutor: string, day: string): Promise<void> {
    await pg.query(
      `insert into sessions (type, learner_user_id, tutor_user_id, mode, status, started_at)
       values ('human_1on1',$1,$2,'video','completed',$3)`,
      [learner, tutor, at(day)],
    );
  }
  async function paidTxn(amountMinor: number, day: string): Promise<void> {
    await pg.query(
      `insert into payment_transactions (payer_type, payer_id, provider, amount_minor, currency, status, webhook_verified_at)
       values ('user',$1,'sslcommerz',$2,'BDT','paid',$3)`,
      [randomUUID(), amountMinor, at(day)],
    );
  }

  beforeAll(async () => {
    pg = await PGlite.create();
    for (const file of readdirSync(MIGRATIONS_DIR)
      .filter((f) => f.endsWith('.sql'))
      .sort()) {
      await pg.exec(readFileSync(join(MIGRATIONS_DIR, file), 'utf8'));
    }
    for (const [code, kind] of [
      ['user_wallet', 'liability'],
      ['platform_revenue', 'revenue'],
      ['tutor_payable', 'liability'],
    ] as [string, string][]) {
      const r = await pg.query<{ id: string }>(
        `insert into ledger_accounts (code, kind) values ($1,$2) returning id`,
        [code, kind],
      );
      accountIds.set(code, r.rows[0]!.id);
    }

    const l1 = randomUUID();
    const l2 = randomUUID();
    const l3 = randomUUID();
    const tu1 = await makeVerifiedTutor(true);
    const tu2 = await makeVerifiedTutor(true);
    await makeVerifiedTutor(false); // pending → not counted in verified

    // In-window completed lessons: 3 learners, 2 active tutors.
    await completedLesson(l1, tu1, '2026-06-12');
    await completedLesson(l2, tu1, '2026-06-13');
    await completedLesson(l3, tu2, '2026-06-14');
    // Out-of-window completed lesson — excluded.
    await completedLesson(l1, tu1, '2026-05-01');
    // In-window but not completed — excluded.
    await pg.query(
      `insert into sessions (type, learner_user_id, tutor_user_id, mode, status, started_at)
       values ('human_1on1',$1,$2,'video','active',$3)`,
      [l2, tu2, at('2026-06-15')],
    );

    // Collected money: 30000 in window, 5000 out of window.
    await paidTxn(20_000, '2026-06-12');
    await paidTxn(10_000, '2026-06-13');
    await paidTxn(5_000, '2026-05-01');

    // Platform revenue recognised in window (balanced lesson_spend group, single statement).
    const groupId = randomUUID();
    await pg.query(
      `insert into ledger_entries
         (txn_group_id, account_id, direction, amount_minor, currency, entry_type, created_at)
       values
         ($1,$2,'debit',10000,'BDT','lesson_spend',$5),
         ($1,$3,'credit',2000,'BDT','lesson_spend',$5),
         ($1,$4,'credit',8000,'BDT','lesson_spend',$5)`,
      [
        groupId,
        accountIds.get('user_wallet'),
        accountIds.get('platform_revenue'),
        accountIds.get('tutor_payable'),
        at('2026-06-12'),
      ],
    );

    const db = drizzle(pg, { schema, casing: 'snake_case' }) as unknown as DrizzleDB;
    service = new ReportingService(new FinanceRepository(db), new MetricsRepository(db));
  });

  afterAll(async () => {
    await pg.close();
  });

  it('summarises KPIs over the window, excluding out-of-range and non-completed rows', async () => {
    const m = await service.metrics('2026-06-10', '2026-06-20');

    expect(m.period).toEqual({ from: '2026-06-10', to: '2026-06-20' });
    expect(m.learners.active).toBe(3);
    expect(m.lessons.completed).toBe(3);
    expect(m.revenue.currency).toBe('BDT');
    expect(m.revenue.grossCollectedMinor).toBe(30_000);
    expect(m.revenue.platformRevenueMinor).toBe(2_000);
    expect(m.arpuMinor).toBe(10_000); // 30000 / 3
    expect(m.tutors).toEqual({ verified: 2, active: 2, utilisation: 1 });
    expect(m.costPerLessonMinor).toBe(0);
    expect(m.costPerLessonPlaceholder).toBe(true);
  });

  it('handles an empty window without dividing by zero', async () => {
    const m = await service.metrics('2026-03-01', '2026-03-31');
    expect(m.learners.active).toBe(0);
    expect(m.lessons.completed).toBe(0);
    expect(m.revenue.grossCollectedMinor).toBe(0);
    expect(m.arpuMinor).toBe(0);
    expect(m.tutors.utilisation).toBe(0); // 0 active over 2 verified
  });

  it('rejects from after to (400)', async () => {
    await expect(service.metrics('2026-06-20', '2026-06-10')).rejects.toMatchObject({
      response: { code: 'invalid_range' },
    });
  });
});

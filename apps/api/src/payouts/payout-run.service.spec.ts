import { randomUUID } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { PGlite } from '@electric-sql/pglite';
import { drizzle } from 'drizzle-orm/pglite';
import type { DrizzleDB } from '../database/drizzle.types';
import * as schema from '../database/schema';
import { KycService } from '../identity/kyc.service';
import { LedgerPostingService } from '../payments/ledger-posting.service';
import { OutboxService } from '../platform/outbox.service';
import type {
  DisbursementProvider,
  DisbursementStatus,
  DisburseInput,
} from '../providers/disbursement/disbursement-provider.interface';
import { PayoutEarningsRepository } from './payout-earnings.repository';
import { PayoutRunService } from './payout-run.service';
import { PayoutsRepository } from './payouts.repository';

const MIGRATIONS_DIR = join(__dirname, '../../../../db/migrations');

/** Toggleable disbursement provider so we can exercise both the sent and failed paths. */
class FakeDisbursement implements DisbursementProvider {
  readonly name = 'mock';
  outcome: DisbursementStatus = 'sent';
  disburse(input: DisburseInput): Promise<{ providerRef: string; status: DisbursementStatus }> {
    return Promise.resolve({ providerRef: `ref_${input.reference}`, status: this.outcome });
  }
  getStatus(): Promise<DisbursementStatus> {
    return Promise.resolve(this.outcome);
  }
}

describe('PayoutRunService (PGlite)', () => {
  let pg: PGlite;
  let posting: LedgerPostingService;
  let payoutRun: PayoutRunService;
  let payoutsRepo: PayoutsRepository;
  let disbursement: FakeDisbursement;

  beforeAll(async () => {
    pg = await PGlite.create();
    for (const file of readdirSync(MIGRATIONS_DIR)
      .filter((f) => f.endsWith('.sql'))
      .sort()) {
      await pg.exec(readFileSync(join(MIGRATIONS_DIR, file), 'utf8'));
    }
    await pg.exec(
      `insert into ledger_accounts (code, kind) values ('tutor_payable','liability'),('gateway_clearing','asset')`,
    );
    const db = drizzle(pg, { schema, casing: 'snake_case' }) as unknown as DrizzleDB;
    posting = new LedgerPostingService(db);
    payoutsRepo = new PayoutsRepository(db);
    disbursement = new FakeDisbursement();
    payoutRun = new PayoutRunService(
      posting,
      disbursement,
      new KycService(db),
      new PayoutEarningsRepository(db),
      payoutsRepo,
      new OutboxService(db),
    );
  });

  afterAll(async () => {
    await pg.close();
  });

  async function createUser(): Promise<string> {
    const r = await pg.query<{ id: string }>(`insert into users (phone) values ($1) returning id`, [
      `+8801${Math.floor(100000000 + Math.random() * 800000000)}`,
    ]);
    return r.rows[0]!.id;
  }
  async function approveKyc(userId: string): Promise<void> {
    await pg.query(
      `insert into kyc_records (user_id, doc_type, doc_ref, status, reviewed_at) values ($1,'nid','ref','approved', now())`,
      [userId],
    );
  }
  // Establish an accrued earning + its tutor_payable credit (a balanced setup post).
  async function accrue(tutorUserId: string, net: number): Promise<void> {
    await posting.post({
      idempotencyKey: `setup:${randomUUID()}`,
      currency: 'BDT',
      entries: [
        {
          accountCode: 'gateway_clearing',
          direction: 'debit',
          amountMinor: net,
          entryType: 'lesson_spend',
        },
        {
          accountCode: 'tutor_payable',
          direction: 'credit',
          amountMinor: net,
          entryType: 'lesson_spend',
        },
      ],
    });
    await pg.query(
      `insert into tutor_earnings (tutor_user_id, session_id, minutes, rate_minor, gross_minor, fee_minor, net_minor, currency, status)
       values ($1, $2, 30, 0, $3, 0, $3, 'BDT', 'accrued')`,
      [tutorUserId, randomUUID(), net],
    );
  }
  async function earningsForTutor(
    tutorUserId: string,
  ): Promise<Array<{ status: string; payout_id: string | null }>> {
    const r = await pg.query<{ status: string; payout_id: string | null }>(
      `select status, payout_id from tutor_earnings where tutor_user_id=$1`,
      [tutorUserId],
    );
    return r.rows;
  }
  async function accountNet(code: string): Promise<number> {
    const r = await pg.query<{ s: string }>(
      `select coalesce(sum(case direction when 'credit' then amount_minor else -amount_minor end),0) as s
       from ledger_entries le join ledger_accounts la on la.id = le.account_id where la.code=$1`,
      [code],
    );
    return Number(r.rows[0]!.s);
  }
  async function owedNet(): Promise<number> {
    const r = await pg.query<{ s: string }>(
      `select coalesce(sum(net_minor),0) as s from tutor_earnings where status in ('accrued','held')`,
    );
    return Number(r.rows[0]!.s);
  }
  async function totalLedger(): Promise<number> {
    const r = await pg.query<{ s: string }>(
      `select coalesce(sum(case direction when 'credit' then amount_minor else -amount_minor end),0) as s from ledger_entries`,
    );
    return Number(r.rows[0]!.s);
  }
  // The core invariant must hold after every operation (CLAUDE.md §6.6).
  async function expectReconciled(): Promise<void> {
    expect(await accountNet('tutor_payable')).toBe(await owedNet());
    expect(await totalLedger()).toBe(0);
  }

  it('pays only accrued earnings, links payout_id, and flips them to paid', async () => {
    const tutor = await createUser();
    await approveKyc(tutor);
    await accrue(tutor, 8_000);
    await accrue(tutor, 8_000);
    disbursement.outcome = 'sent';

    const summary = await payoutRun.runPayout({ tutorUserId: tutor });

    expect(summary.tutorsPaid).toBe(1);
    expect(summary.payouts).toHaveLength(1);
    expect(summary.payouts[0]!.amountMinor).toBe(16_000);
    expect(summary.payouts[0]!.status).toBe('sent');

    const earnings = await earningsForTutor(tutor);
    expect(earnings.every((e) => e.status === 'paid' && e.payout_id !== null)).toBe(true);
    await expectReconciled();
  });

  it('re-running does not double-pay (idempotent via earning status)', async () => {
    const tutor = await createUser();
    await approveKyc(tutor);
    await accrue(tutor, 5_000);

    await payoutRun.runPayout({ tutorUserId: tutor });
    const tutorPayableAfterFirst = await accountNet('tutor_payable');
    const second = await payoutRun.runPayout({ tutorUserId: tutor });

    expect(second.tutorsPaid).toBe(0);
    expect(second.payouts).toHaveLength(0);
    expect(await accountNet('tutor_payable')).toBe(tutorPayableAfterFirst); // unchanged
    await expectReconciled();
  });

  it('holds a tutor with no approved KYC instead of paying', async () => {
    const tutor = randomUUID(); // not a real user → no KYC record
    await accrue(tutor, 7_000);

    const summary = await payoutRun.runPayout({ tutorUserId: tutor });

    expect(summary.tutorsPaid).toBe(0);
    expect(summary.tutorsHeld).toBe(1);
    expect(summary.payouts).toHaveLength(0);
    const earnings = await earningsForTutor(tutor);
    expect(earnings.every((e) => e.status === 'held' && e.payout_id === null)).toBe(true);
    await expectReconciled(); // held earnings still counted in tutor_payable
  });

  it('a failed disbursement leaves the payout retryable and the earning recoverable', async () => {
    const tutor = await createUser();
    await approveKyc(tutor);
    await accrue(tutor, 9_000);

    disbursement.outcome = 'failed';
    const summary = await payoutRun.runPayout({ tutorUserId: tutor });
    const payoutId = summary.payouts[0]!.id;
    expect(summary.payouts[0]!.status).toBe('failed');
    // The ledger already settled (earning paid + linked) — recoverable via retry, not re-post.
    expect((await earningsForTutor(tutor)).every((e) => e.status === 'paid')).toBe(true);
    await expectReconciled();

    disbursement.outcome = 'sent';
    const retried = await payoutRun.retryPayout(payoutId);
    expect(retried.status).toBe('sent');
    expect(retried.providerRef).not.toBeNull();
    await expectReconciled();
  });
});

import { randomUUID } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { UnprocessableEntityException } from '@nestjs/common';
import { PGlite } from '@electric-sql/pglite';
import { drizzle } from 'drizzle-orm/pglite';
import type { DrizzleDB } from '../database/drizzle.types';
import * as schema from '../database/schema';
import { EarningsRepository } from './earnings.repository';
import { EntitlementsRepository } from './entitlements.repository';
import { LedgerPostingService } from './ledger-posting.service';
import { LessonChargeService, type ChargeSessionInput } from './lesson-charge.service';
import type { SeatCoverage, SeatEligibilityPort } from './seat-eligibility.port';
import { WalletsRepository } from './wallets.repository';

const MIGRATIONS_DIR = join(__dirname, '../../../../db/migrations');
const GROSS = 10_000;
const FEE = 2_000;

describe('LessonChargeService — B2B seat claim (PGlite)', () => {
  let pg: PGlite;
  let charge: LessonChargeService;
  // The stub port stands in for the B2B context; tests set the coverage it returns.
  let coverage: SeatCoverage | null = null;

  const futureEnd = new Date('2027-01-01T00:00:00.000Z');

  beforeAll(async () => {
    pg = await PGlite.create();
    for (const file of readdirSync(MIGRATIONS_DIR)
      .filter((f) => f.endsWith('.sql'))
      .sort()) {
      await pg.exec(readFileSync(join(MIGRATIONS_DIR, file), 'utf8'));
    }
    await pg.exec(
      `insert into ledger_accounts (code, kind) values ('user_wallet','liability'),('platform_revenue','revenue'),('tutor_payable','liability'),('gateway_clearing','asset')`,
    );
    const db = drizzle(pg, { schema, casing: 'snake_case' }) as unknown as DrizzleDB;
    const seatPort: SeatEligibilityPort = { findCoverageForUser: async () => coverage };
    charge = new LessonChargeService(
      new LedgerPostingService(db),
      new WalletsRepository(db),
      new EntitlementsRepository(db),
      new EarningsRepository(db),
      seatPort,
    );
  });

  afterAll(async () => {
    await pg.close();
  });

  function input(learnerUserId: string): ChargeSessionInput {
    return {
      sessionId: randomUUID(),
      learnerUserId,
      tutorUserId: randomUUID(),
      currency: 'BDT',
      grossMinor: GROSS,
      feeMinor: FEE,
      minutes: 30,
    };
  }
  async function createWallet(userId: string, balance: number): Promise<void> {
    await pg.query(
      `insert into wallets (owner_user_id, currency, balance_cached_minor) values ($1,'BDT',$2)`,
      [userId, balance],
    );
  }
  async function walletBalance(userId: string): Promise<number> {
    const r = await pg.query<{ b: string }>(
      `select coalesce((select balance_cached_minor from wallets where owner_user_id=$1),0) as b`,
      [userId],
    );
    return Number(r.rows[0]!.b);
  }
  async function seatRows(
    userId: string,
    subId: string,
  ): Promise<{ status: string; expires_at: string | null }[]> {
    const r = await pg.query<{ status: string; expires_at: string | null }>(
      `select status, expires_at from entitlements where owner_user_id=$1 and source_org_subscription_id=$2 and kind='seat' and deleted_at is null`,
      [userId, subId],
    );
    return r.rows;
  }
  async function seatCount(subId: string): Promise<number> {
    const r = await pg.query<{ n: string }>(
      `select count(*) as n from entitlements where source_org_subscription_id=$1 and kind='seat' and deleted_at is null`,
      [subId],
    );
    return Number(r.rows[0]!.n);
  }
  async function groupSum(txnGroupId: string): Promise<number> {
    const r = await pg.query<{ s: string }>(
      `select coalesce(sum(case direction when 'credit' then amount_minor else -amount_minor end),0) as s
       from ledger_entries where txn_group_id=$1`,
      [txnGroupId],
    );
    return Number(r.rows[0]!.s);
  }

  it('claims a seat for a covered learner and funds the lesson (wallet untouched)', async () => {
    const subId = randomUUID();
    coverage = { orgSubscriptionId: subId, seats: 5, periodEnd: futureEnd };
    const learner = input(randomUUID());

    const result = await charge.chargeSession(learner);

    expect(result.fundedByEntitlement).toBe(true);
    const seats = await seatRows(learner.learnerUserId, subId);
    expect(seats).toHaveLength(1);
    expect(seats[0]!.status).toBe('active');
    expect(seats[0]!.expires_at).not.toBeNull();
    expect(await walletBalance(learner.learnerUserId)).toBe(0); // never debited the wallet
    expect(await groupSum(result.txnGroupId)).toBe(0); // balanced reclassify (platform_revenue→tutor_payable)
  });

  it('reuses the same seat on the learner’s next lesson (no second claim)', async () => {
    const subId = randomUUID();
    coverage = { orgSubscriptionId: subId, seats: 5, periodEnd: futureEnd };
    const learnerId = randomUUID();

    await charge.chargeSession(input(learnerId));
    const second = await charge.chargeSession(input(learnerId));

    expect(second.fundedByEntitlement).toBe(true);
    expect(await seatCount(subId)).toBe(1); // still exactly one seat for this member+sub
  });

  it('falls back to the wallet when capacity is exhausted', async () => {
    const subId = randomUUID();
    coverage = { orgSubscriptionId: subId, seats: 1, periodEnd: futureEnd };

    const memberA = randomUUID();
    await charge.chargeSession(input(memberA)); // claims the only seat
    expect(await seatCount(subId)).toBe(1);

    const memberB = randomUUID();
    await createWallet(memberB, 100_000);
    const result = await charge.chargeSession(input(memberB));

    expect(result.fundedByEntitlement).toBe(false); // no capacity → wallet path
    expect(await walletBalance(memberB)).toBe(100_000 - GROSS); // wallet debited the gross
    expect(await seatCount(subId)).toBe(1); // memberB did NOT claim
  });

  it('rejects when uncovered and the wallet is empty (insufficient funds)', async () => {
    coverage = null;
    await expect(charge.chargeSession(input(randomUUID()))).rejects.toBeInstanceOf(
      UnprocessableEntityException,
    );
  });
});

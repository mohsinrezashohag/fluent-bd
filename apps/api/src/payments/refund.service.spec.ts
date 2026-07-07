import { randomUUID } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { PGlite } from '@electric-sql/pglite';
import { drizzle } from 'drizzle-orm/pglite';
import type { DrizzleDB } from '../database/drizzle.types';
import * as schema from '../database/schema';
import { EarningsRepository } from './earnings.repository';
import { EntitlementsRepository } from './entitlements.repository';
import { LedgerPostingService } from './ledger-posting.service';
import { LessonChargeService, type ChargeSessionInput } from './lesson-charge.service';
import { RefundService } from './refund.service';
import { WalletsRepository } from './wallets.repository';

const MIGRATIONS_DIR = join(__dirname, '../../../../db/migrations');
const GROSS = 10_000;
const FEE = 2_000;

describe('RefundService (PGlite)', () => {
  let pg: PGlite;
  let charge: LessonChargeService;
  let refund: RefundService;

  beforeAll(async () => {
    pg = await PGlite.create();
    for (const file of readdirSync(MIGRATIONS_DIR)
      .filter((f) => f.endsWith('.sql'))
      .sort()) {
      await pg.exec(readFileSync(join(MIGRATIONS_DIR, file), 'utf8'));
    }
    await pg.exec(
      `insert into ledger_accounts (code, kind) values ('user_wallet','liability'),('platform_revenue','revenue'),('tutor_payable','liability')`,
    );
    const db = drizzle(pg, { schema, casing: 'snake_case' }) as unknown as DrizzleDB;
    const posting = new LedgerPostingService(db);
    const wallets = new WalletsRepository(db);
    const entitlements = new EntitlementsRepository(db);
    const earnings = new EarningsRepository(db);
    charge = new LessonChargeService(posting, wallets, entitlements, earnings);
    refund = new RefundService(posting, wallets, entitlements, earnings);
  });

  afterAll(async () => {
    await pg.close();
  });

  async function createWallet(userId: string, balance: number): Promise<void> {
    await pg.query(
      `insert into wallets (owner_user_id, currency, balance_cached_minor) values ($1,'BDT',$2)`,
      [userId, balance],
    );
  }
  async function createLessonPack(userId: string, units: number): Promise<string> {
    const r = await pg.query<{ id: string }>(
      `insert into entitlements (owner_user_id, kind, remaining_units, status) values ($1,'lesson_pack',$2,'active') returning id`,
      [userId, units],
    );
    return r.rows[0]!.id;
  }
  async function walletBalance(userId: string): Promise<number> {
    const r = await pg.query<{ b: string }>(
      `select coalesce((select balance_cached_minor from wallets where owner_user_id=$1),0) as b`,
      [userId],
    );
    return Number(r.rows[0]!.b);
  }
  async function packUnits(id: string): Promise<{ units: number; status: string }> {
    const r = await pg.query<{ remaining_units: number; status: string }>(
      `select remaining_units, status from entitlements where id=$1`,
      [id],
    );
    return { units: r.rows[0]!.remaining_units, status: r.rows[0]!.status };
  }
  async function accountNet(code: string): Promise<number> {
    const r = await pg.query<{ s: string }>(
      `select coalesce(sum(case direction when 'credit' then amount_minor else -amount_minor end),0) as s
       from ledger_entries le join ledger_accounts la on la.id = le.account_id where la.code = $1`,
      [code],
    );
    return Number(r.rows[0]!.s);
  }
  async function totalLedger(): Promise<number> {
    const r = await pg.query<{ s: string }>(
      `select coalesce(sum(case direction when 'credit' then amount_minor else -amount_minor end),0) as s from ledger_entries`,
    );
    return Number(r.rows[0]!.s);
  }
  async function earningStatus(sessionId: string): Promise<string> {
    const r = await pg.query<{ status: string }>(
      `select status from tutor_earnings where session_id=$1`,
      [sessionId],
    );
    return r.rows[0]!.status;
  }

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

  it('reverses a wallet-funded charge and leaves the ledger balanced', async () => {
    const learner = randomUUID();
    await createWallet(learner, 100_000);
    const session = input(learner);
    await charge.chargeSession(session);
    expect(await walletBalance(learner)).toBe(90_000);

    const result = await refund.refundSession(session.sessionId);

    expect(result.alreadyRefunded).toBe(false);
    expect(await walletBalance(learner)).toBe(100_000); // gross credited back
    expect(await earningStatus(session.sessionId)).toBe('reversed');
    // Every affected account nets to zero after charge + reversal, and the whole ledger balances.
    expect(await accountNet('user_wallet')).toBe(0);
    expect(await accountNet('platform_revenue')).toBe(0);
    expect(await accountNet('tutor_payable')).toBe(0);
    expect(await totalLedger()).toBe(0);
  });

  it('reverses an entitlement-funded charge and restores the entitlement', async () => {
    const learner = randomUUID();
    const packId = await createLessonPack(learner, 5);
    const session = input(learner);
    const charged = await charge.chargeSession(session);
    expect(charged.fundedByEntitlement).toBe(true);
    expect((await packUnits(packId)).units).toBe(4);

    await refund.refundSession(session.sessionId);

    const pack = await packUnits(packId);
    expect(pack.units).toBe(5); // unit restored
    expect(pack.status).toBe('active');
    expect(await earningStatus(session.sessionId)).toBe('reversed');
    expect(await totalLedger()).toBe(0);
  });

  it('is idempotent: refunding twice does not double-restore', async () => {
    const learner = randomUUID();
    await createWallet(learner, 100_000);
    const session = input(learner);
    await charge.chargeSession(session);

    const first = await refund.refundSession(session.sessionId);
    const second = await refund.refundSession(session.sessionId);

    expect(first.alreadyRefunded).toBe(false);
    expect(second.alreadyRefunded).toBe(true);
    expect(await walletBalance(learner)).toBe(100_000); // credited back exactly once
  });
});

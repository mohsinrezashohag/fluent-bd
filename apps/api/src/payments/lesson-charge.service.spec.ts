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
import { WalletsRepository } from './wallets.repository';

const MIGRATIONS_DIR = join(__dirname, '../../../../db/migrations');
const GROSS = 10_000;
const FEE = 2_000;
const NET = GROSS - FEE; // 8_000

describe('LessonChargeService (PGlite)', () => {
  let pg: PGlite;
  let charge: LessonChargeService;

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
    charge = new LessonChargeService(
      new LedgerPostingService(db),
      new WalletsRepository(db),
      new EntitlementsRepository(db),
      new EarningsRepository(db),
    );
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
  async function groupSum(txnGroupId: string): Promise<number> {
    const r = await pg.query<{ s: string }>(
      `select coalesce(sum(case direction when 'credit' then amount_minor else -amount_minor end),0) as s
       from ledger_entries where txn_group_id=$1`,
      [txnGroupId],
    );
    return Number(r.rows[0]!.s);
  }
  async function earningCount(sessionId: string): Promise<number> {
    const r = await pg.query<{ n: string }>(
      `select count(*) as n from tutor_earnings where session_id=$1`,
      [sessionId],
    );
    return Number(r.rows[0]!.n);
  }
  async function earningNet(sessionId: string): Promise<number> {
    const r = await pg.query<{ net_minor: string }>(
      `select net_minor from tutor_earnings where session_id=$1`,
      [sessionId],
    );
    return Number(r.rows[0]!.net_minor);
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

  it('consumes a valid entitlement before touching the wallet (§6.8)', async () => {
    const learner = randomUUID();
    await createWallet(learner, 100_000);
    const packId = await createLessonPack(learner, 5);

    const result = await charge.chargeSession(input(learner));

    expect(result.fundedByEntitlement).toBe(true);
    expect((await packUnits(packId)).units).toBe(4); // one consumed
    expect(await walletBalance(learner)).toBe(100_000); // wallet untouched
    expect(await groupSum(result.txnGroupId)).toBe(0); // balanced split
  });

  it('debits the wallet when there is no entitlement, splitting into fee + tutor net', async () => {
    const learner = randomUUID();
    await createWallet(learner, 100_000);
    const session = input(learner);

    const result = await charge.chargeSession(session);

    expect(result.fundedByEntitlement).toBe(false);
    expect(await walletBalance(learner)).toBe(100_000 - GROSS); // debited gross
    expect(await groupSum(result.txnGroupId)).toBe(0);
    expect(await earningCount(session.sessionId)).toBe(1);
    expect(await earningNet(session.sessionId)).toBe(NET);
  });

  it('rejects a charge when the wallet has insufficient funds', async () => {
    const learner = randomUUID();
    await createWallet(learner, 1_000); // less than GROSS
    await expect(charge.chargeSession(input(learner))).rejects.toThrow(
      UnprocessableEntityException,
    );
  });

  it('is idempotent: a session charges once even if completion fires twice', async () => {
    const learner = randomUUID();
    await createWallet(learner, 100_000);
    const packId = await createLessonPack(learner, 5);
    const session = input(learner);

    const first = await charge.chargeSession(session);
    const second = await charge.chargeSession(session);

    expect(first.alreadyCharged).toBe(false);
    expect(second.alreadyCharged).toBe(true);
    expect(second.txnGroupId).toBe(first.txnGroupId);
    expect((await packUnits(packId)).units).toBe(4); // consumed once, not twice
    expect(await earningCount(session.sessionId)).toBe(1); // exactly one earning
  });
});

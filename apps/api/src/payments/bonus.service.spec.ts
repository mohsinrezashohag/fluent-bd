import { randomUUID } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { PGlite } from '@electric-sql/pglite';
import { drizzle } from 'drizzle-orm/pglite';
import type { DrizzleDB, DrizzleTx } from '../database/drizzle.types';
import * as schema from '../database/schema';
import { BonusService } from './bonus.service';
import { LedgerPostingService } from './ledger-posting.service';
import { WalletsRepository } from './wallets.repository';

const MIGRATIONS_DIR = join(__dirname, '../../../../db/migrations');
const REWARD = 5_000;

describe('BonusService (PGlite)', () => {
  let pg: PGlite;
  let bonus: BonusService;

  beforeAll(async () => {
    pg = await PGlite.create();
    for (const file of readdirSync(MIGRATIONS_DIR)
      .filter((f) => f.endsWith('.sql'))
      .sort()) {
      await pg.exec(readFileSync(join(MIGRATIONS_DIR, file), 'utf8'));
    }
    await pg.exec(
      `insert into ledger_accounts (code, kind) values ('user_wallet','liability'),('promo','expense')`,
    );
    const db = drizzle(pg, { schema, casing: 'snake_case' }) as unknown as DrizzleDB;
    bonus = new BonusService(new LedgerPostingService(db), new WalletsRepository(db));
  });

  afterAll(async () => {
    await pg.close();
  });

  async function walletBalance(userId: string): Promise<number> {
    const r = await pg.query<{ b: string }>(
      `select coalesce((select balance_cached_minor from wallets where owner_user_id=$1),0) as b`,
      [userId],
    );
    return Number(r.rows[0]!.b);
  }
  async function groupSum(txnGroupId: string): Promise<number> {
    const r = await pg.query<{ s: string }>(
      `select coalesce(sum(case direction when 'credit' then amount_minor else -amount_minor end),0) as s
       from ledger_entries where txn_group_id=$1`,
      [txnGroupId],
    );
    return Number(r.rows[0]!.s);
  }
  async function entryCount(refType: string, refId: string): Promise<number> {
    const r = await pg.query<{ n: string }>(
      `select count(*) as n from ledger_entries where ref_type=$1 and ref_id=$2`,
      [refType, refId],
    );
    return Number(r.rows[0]!.n);
  }

  it('credits the referrer wallet with a balanced bonus group', async () => {
    const referrer = randomUUID();
    const referralId = randomUUID();

    const result = await bonus.grantReferralBonus({
      referrerUserId: referrer,
      referralId,
      amountMinor: REWARD,
      currency: 'BDT',
    });

    expect(result.idempotent).toBe(false);
    expect(await groupSum(result.txnGroupId)).toBe(0); // double-entry nets to zero
    expect(await walletBalance(referrer)).toBe(REWARD); // wallet credited
    expect(await entryCount('referral', referralId)).toBe(2); // debit promo + credit wallet
  });

  it('is idempotent per referral: a second grant never double-credits, onPosted runs once', async () => {
    const referrer = randomUUID();
    const referralId = randomUUID();
    const input = { referrerUserId: referrer, referralId, amountMinor: REWARD, currency: 'BDT' };
    let onPostedRuns = 0;
    const onPosted = async (_tx: DrizzleTx): Promise<void> => {
      onPostedRuns += 1;
    };

    const first = await bonus.grantReferralBonus(input, onPosted);
    const second = await bonus.grantReferralBonus(input, onPosted);

    expect(first.idempotent).toBe(false);
    expect(second.idempotent).toBe(true);
    expect(second.txnGroupId).toBe(first.txnGroupId); // same original group
    expect(await walletBalance(referrer)).toBe(REWARD); // credited once, not twice
    expect(await entryCount('referral', referralId)).toBe(2); // exactly one balanced pair
    expect(onPostedRuns).toBe(1); // skipped on the idempotent replay
  });
});

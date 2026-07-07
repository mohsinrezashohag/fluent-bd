import { randomUUID } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { PGlite } from '@electric-sql/pglite';
import { drizzle } from 'drizzle-orm/pglite';
import type { DrizzleDB } from '../database/drizzle.types';
import * as schema from '../database/schema';
import { BonusService } from '../payments/bonus.service';
import { LedgerPostingService } from '../payments/ledger-posting.service';
import { WalletsRepository } from '../payments/wallets.repository';
import type { OutboxEventRow } from '../platform/outbox-handler';
import { OutboxHandlerRegistry } from '../platform/outbox-handler.registry';
import { ReferralRewardOnSessionCompletedHandler } from './referral-reward-on-session-completed.handler';
import { REFERRAL_REWARD_MINOR, REWARD_STATUS } from './referrals.constants';
import { ReferralsRepository } from './referrals.repository';
import { ReferralsService } from './referrals.service';

const MIGRATIONS_DIR = join(__dirname, '../../../../db/migrations');

function event(learnerUserId?: string): OutboxEventRow {
  const sessionId = randomUUID();
  const now = new Date();
  return {
    id: randomUUID(),
    createdAt: now,
    updatedAt: now,
    deletedAt: null,
    metadata: {},
    aggregateType: 'session',
    aggregateId: sessionId,
    eventType: 'session.completed',
    payload: { sessionId, learnerUserId, minutes: 0 },
    publishedAt: null,
  } as OutboxEventRow;
}

describe('ReferralRewardOnSessionCompletedHandler (PGlite)', () => {
  let pg: PGlite;
  let handler: ReferralRewardOnSessionCompletedHandler;
  let referralsRepo: ReferralsRepository;
  let referralsService: ReferralsService;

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
    referralsRepo = new ReferralsRepository(db);
    referralsService = new ReferralsService(referralsRepo);
    const bonus = new BonusService(new LedgerPostingService(db), new WalletsRepository(db));
    handler = new ReferralRewardOnSessionCompletedHandler(
      referralsRepo,
      bonus,
      new OutboxHandlerRegistry(),
    );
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
  async function bonusGroupCount(referralId: string): Promise<number> {
    const r = await pg.query<{ n: string }>(
      `select count(distinct txn_group_id) as n from ledger_entries where ref_type='referral' and ref_id=$1`,
      [referralId],
    );
    return Number(r.rows[0]!.n);
  }
  async function rewardStatus(referralId: string): Promise<string> {
    const r = await pg.query<{ reward_status: string }>(
      `select reward_status from referrals where id=$1`,
      [referralId],
    );
    return r.rows[0]!.reward_status;
  }
  async function groupSumFor(referralId: string): Promise<number> {
    const r = await pg.query<{ s: string }>(
      `select coalesce(sum(case direction when 'credit' then amount_minor else -amount_minor end),0) as s
       from ledger_entries where ref_type='referral' and ref_id=$1`,
      [referralId],
    );
    return Number(r.rows[0]!.s);
  }

  /** Seed a redeemed referral (referrer's code + referee linked); return the ids it spans. */
  async function redeemedReferral(): Promise<{
    referralId: string;
    referrer: string;
    referee: string;
  }> {
    const referrer = randomUUID();
    const referee = randomUUID();
    const { code } = await referralsService.getMyReferral(referrer);
    await referralsService.redeem(referee, code);
    const referral = (await referralsRepo.findByReferee(referee))!;
    return { referralId: referral.id, referrer, referee };
  }

  it('grants the bonus to the referrer when the referee completes a lesson', async () => {
    const { referralId, referrer, referee } = await redeemedReferral();

    await handler.handle(event(referee));

    expect(await walletBalance(referrer)).toBe(REFERRAL_REWARD_MINOR);
    expect(await groupSumFor(referralId)).toBe(0); // balanced
    expect(await rewardStatus(referralId)).toBe(REWARD_STATUS.GRANTED);
    expect(await bonusGroupCount(referralId)).toBe(1);
  });

  it('does not double-grant on re-delivery or a second lesson', async () => {
    const { referralId, referrer, referee } = await redeemedReferral();

    await handler.handle(event(referee)); // first lesson → granted
    await handler.handle(event(referee)); // re-delivery / second lesson → no-op

    expect(await walletBalance(referrer)).toBe(REFERRAL_REWARD_MINOR); // credited once
    expect(await bonusGroupCount(referralId)).toBe(1); // exactly one bonus group
    expect(await rewardStatus(referralId)).toBe(REWARD_STATUS.GRANTED);
  });

  it('no-ops for a learner who was never referred', async () => {
    const stranger = randomUUID();
    await expect(handler.handle(event(stranger))).resolves.toBeUndefined();
    expect(await walletBalance(stranger)).toBe(0);
  });

  it('no-ops when the event has no learner', async () => {
    await expect(handler.handle(event(undefined))).resolves.toBeUndefined();
  });
});

import { randomUUID } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { BadRequestException, ConflictException, NotFoundException } from '@nestjs/common';
import { PGlite } from '@electric-sql/pglite';
import { drizzle } from 'drizzle-orm/pglite';
import type { DrizzleDB } from '../database/drizzle.types';
import * as schema from '../database/schema';
import { REWARD_STATUS } from './referrals.constants';
import { ReferralsRepository } from './referrals.repository';
import { ReferralsService } from './referrals.service';

const MIGRATIONS_DIR = join(__dirname, '../../../../db/migrations');

describe('ReferralsService (PGlite)', () => {
  let pg: PGlite;
  let repo: ReferralsRepository;
  let service: ReferralsService;

  beforeAll(async () => {
    pg = await PGlite.create();
    for (const file of readdirSync(MIGRATIONS_DIR)
      .filter((f) => f.endsWith('.sql'))
      .sort()) {
      await pg.exec(readFileSync(join(MIGRATIONS_DIR, file), 'utf8'));
    }
    const db = drizzle(pg, { schema, casing: 'snake_case' }) as unknown as DrizzleDB;
    repo = new ReferralsRepository(db);
    service = new ReferralsService(repo);
  });

  afterAll(async () => {
    await pg.close();
  });

  it('issues one stable code per user (idempotent find-or-create)', async () => {
    const user = randomUUID();
    const first = await service.getMyReferral(user);
    const second = await service.getMyReferral(user);

    expect(first.code).toHaveLength(8);
    expect(first.rewardStatus).toBe(REWARD_STATUS.PENDING);
    expect(first.refereeUserId).toBeNull();
    expect(second.code).toBe(first.code); // same code, not a new one
  });

  it('redeem links the referee and moves the referral to redeemed', async () => {
    const referrer = randomUUID();
    const referee = randomUUID();
    const { code } = await service.getMyReferral(referrer);

    const view = await service.redeem(referee, code);

    expect(view.rewardStatus).toBe(REWARD_STATUS.REDEEMED);
    expect(view.refereeUserId).toBe(referee);
  });

  it('rejects an unknown code (404)', async () => {
    await expect(service.redeem(randomUUID(), 'NOPE1234')).rejects.toBeInstanceOf(
      NotFoundException,
    );
  });

  it('rejects self-referral (400)', async () => {
    const user = randomUUID();
    const { code } = await service.getMyReferral(user);
    await expect(service.redeem(user, code)).rejects.toBeInstanceOf(BadRequestException);
  });

  it('rejects redeeming a code that is already redeemed (409)', async () => {
    const referrer = randomUUID();
    const refereeA = randomUUID();
    const refereeB = randomUUID();
    const { code } = await service.getMyReferral(referrer);

    await service.redeem(refereeA, code);
    await expect(service.redeem(refereeB, code)).rejects.toBeInstanceOf(ConflictException);
  });

  it('rejects a referee who has already redeemed any code (409 already_referred)', async () => {
    const referrerA = randomUUID();
    const referrerB = randomUUID();
    const referee = randomUUID();
    const a = await service.getMyReferral(referrerA);
    const b = await service.getMyReferral(referrerB);

    await service.redeem(referee, a.code);
    await expect(service.redeem(referee, b.code)).rejects.toBeInstanceOf(ConflictException);
  });
});

import { randomUUID } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { BadRequestException } from '@nestjs/common';
import { PGlite } from '@electric-sql/pglite';
import { drizzle } from 'drizzle-orm/pglite';
import type { DrizzleDB } from '../database/drizzle.types';
import * as schema from '../database/schema';
import { LedgerPostingService, type LedgerEntryInput } from './ledger-posting.service';
import { LEDGER_ACCOUNT } from './payments.constants';

const MIGRATIONS_DIR = join(__dirname, '../../../../db/migrations');

describe('LedgerPostingService (PGlite — real ledger)', () => {
  let pg: PGlite;
  let posting: LedgerPostingService;

  beforeAll(async () => {
    pg = await PGlite.create();
    for (const file of readdirSync(MIGRATIONS_DIR)
      .filter((f) => f.endsWith('.sql'))
      .sort()) {
      await pg.exec(readFileSync(join(MIGRATIONS_DIR, file), 'utf8'));
    }
    // Seed only the ledger accounts this suite posts against (by their exact codes).
    await pg.exec(
      `insert into ledger_accounts (code, kind) values ('gateway_clearing','asset'),('user_wallet','liability')`,
    );
    posting = new LedgerPostingService(
      drizzle(pg, { schema, casing: 'snake_case' }) as unknown as DrizzleDB,
    );
  });

  afterAll(async () => {
    await pg.close();
  });

  async function createWallet(): Promise<string> {
    const res = await pg.query<{ id: string }>(
      `insert into wallets (owner_user_id, currency) values ($1,'BDT') returning id`,
      [randomUUID()],
    );
    return res.rows[0]!.id;
  }

  async function walletBalance(walletId: string): Promise<number> {
    const res = await pg.query<{ b: string }>(
      `select balance_cached_minor as b from wallets where id = $1`,
      [walletId],
    );
    return Number(res.rows[0]!.b);
  }

  async function ledgerSumForWallet(walletId: string): Promise<number> {
    const res = await pg.query<{ s: string }>(
      `select coalesce(sum(case direction when 'credit' then amount_minor else -amount_minor end),0) as s
       from ledger_entries where wallet_id = $1`,
      [walletId],
    );
    return Number(res.rows[0]!.s);
  }

  async function entryCount(): Promise<number> {
    const res = await pg.query<{ n: string }>(`select count(*) as n from ledger_entries`);
    return Number(res.rows[0]!.n);
  }

  function topupEntries(walletId: string, amount: number): LedgerEntryInput[] {
    return [
      {
        accountCode: LEDGER_ACCOUNT.GATEWAY_CLEARING,
        direction: 'debit',
        amountMinor: amount,
        entryType: 'topup',
      },
      {
        accountCode: LEDGER_ACCOUNT.USER_WALLET,
        direction: 'credit',
        amountMinor: amount,
        walletId,
        entryType: 'topup',
      },
    ];
  }

  it('commits a balanced group and credits the wallet from the entries', async () => {
    const walletId = await createWallet();
    const result = await posting.post({
      idempotencyKey: `key-${randomUUID()}`,
      currency: 'BDT',
      entries: topupEntries(walletId, 50_000),
    });

    expect(result.idempotent).toBe(false);
    expect(result.entries).toHaveLength(2);
    expect(await walletBalance(walletId)).toBe(50_000);
    expect(await ledgerSumForWallet(walletId)).toBe(50_000);
  });

  it('rejects an unbalanced group (primary check) and writes nothing', async () => {
    const walletId = await createWallet();
    const before = await entryCount();
    await expect(
      posting.post({
        idempotencyKey: `key-${randomUUID()}`,
        currency: 'BDT',
        entries: [
          {
            accountCode: LEDGER_ACCOUNT.GATEWAY_CLEARING,
            direction: 'debit',
            amountMinor: 100,
            entryType: 'topup',
          },
          {
            accountCode: LEDGER_ACCOUNT.USER_WALLET,
            direction: 'credit',
            amountMinor: 50,
            walletId,
            entryType: 'topup',
          },
        ],
      }),
    ).rejects.toThrow(BadRequestException);
    expect(await entryCount()).toBe(before);
    expect(await walletBalance(walletId)).toBe(0);
  });

  it('rejects non-positive amounts', async () => {
    const walletId = await createWallet();
    await expect(
      posting.post({
        idempotencyKey: `key-${randomUUID()}`,
        currency: 'BDT',
        entries: [
          {
            accountCode: LEDGER_ACCOUNT.GATEWAY_CLEARING,
            direction: 'debit',
            amountMinor: 0,
            entryType: 'topup',
          },
          {
            accountCode: LEDGER_ACCOUNT.USER_WALLET,
            direction: 'credit',
            amountMinor: 0,
            walletId,
            entryType: 'topup',
          },
        ],
      }),
    ).rejects.toThrow(BadRequestException);
  });

  it('is idempotent: a repeated Idempotency-Key does not double-credit', async () => {
    const walletId = await createWallet();
    const key = `key-${randomUUID()}`;
    const entries = topupEntries(walletId, 50_000);

    const first = await posting.post({ idempotencyKey: key, currency: 'BDT', entries });
    const second = await posting.post({ idempotencyKey: key, currency: 'BDT', entries });

    expect(first.idempotent).toBe(false);
    expect(second.idempotent).toBe(true);
    expect(second.txnGroupId).toBe(first.txnGroupId);
    // Credited exactly once.
    expect(await walletBalance(walletId)).toBe(50_000);
    expect(await ledgerSumForWallet(walletId)).toBe(50_000);
  });

  it('keeps wallet balance equal to the summed ledger entries across multiple posts', async () => {
    const walletId = await createWallet();
    await posting.post({
      idempotencyKey: `k1-${randomUUID()}`,
      currency: 'BDT',
      entries: topupEntries(walletId, 30_000),
    });
    await posting.post({
      idempotencyKey: `k2-${randomUUID()}`,
      currency: 'BDT',
      entries: topupEntries(walletId, 20_000),
    });

    expect(await walletBalance(walletId)).toBe(50_000);
    expect(await walletBalance(walletId)).toBe(await ledgerSumForWallet(walletId));
  });
});

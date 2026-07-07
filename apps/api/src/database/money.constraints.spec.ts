import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { PGlite } from '@electric-sql/pglite';

/**
 * Money-core DB constraint tests (CLAUDE.md §6). These run the REAL migration SQL — including the
 * custom deferred zero-sum trigger, the positive-amount CHECKs, and the partial-unique idempotency
 * indexes — against an in-process Postgres (PGlite, no Docker) and assert the constraints actually
 * fire. Migration 0002 is self-contained (cross-context refs are plain UUIDs), so it applies alone.
 */

// Minimal structural type so we can pass either the PGlite client or a transaction handle.
type Queryable = { query: (sql: string, params?: unknown[]) => Promise<unknown> };

const MIGRATION_PATH = join(__dirname, '../../../../db/migrations/0002_money_core.sql');

describe('money core DB constraints (PGlite)', () => {
  let pg: PGlite;
  let accountId: string;

  beforeAll(async () => {
    pg = await PGlite.create();
    await pg.exec(readFileSync(MIGRATION_PATH, 'utf8'));
    const seeded = await pg.query<{ id: string }>(
      `insert into ledger_accounts (code, kind) values ('platform_revenue', 'revenue') returning id`,
    );
    const id = seeded.rows[0]?.id;
    if (!id) throw new Error('failed to seed ledger_accounts');
    accountId = id;
  });

  afterAll(async () => {
    await pg.close();
  });

  function insertEntry(
    tx: Queryable,
    txnGroupId: string,
    direction: 'debit' | 'credit',
    amountMinor: number,
  ): Promise<unknown> {
    return tx.query(
      `insert into ledger_entries (txn_group_id, account_id, direction, amount_minor, currency, entry_type)
       values ($1, $2, $3, $4, 'BDT', 'test')`,
      [txnGroupId, accountId, direction, amountMinor],
    );
  }

  function insertPaymentTx(amountMinor: number, idempotencyKey?: string): Promise<unknown> {
    if (idempotencyKey === undefined) {
      return pg.query(
        `insert into payment_transactions (payer_type, payer_id, provider, amount_minor, currency)
         values ('user', $1, 'mock', $2, 'BDT')`,
        [randomUUID(), amountMinor],
      );
    }
    return pg.query(
      `insert into payment_transactions (payer_type, payer_id, provider, amount_minor, currency, idempotency_key)
       values ('user', $1, 'mock', $2, 'BDT', $3)`,
      [randomUUID(), amountMinor, idempotencyKey],
    );
  }

  it('zero-sum trigger is DEFERRED: a balanced txn_group commits (an immediate check would reject the first row)', async () => {
    const group = randomUUID();
    const result = await pg.transaction(async (tx) => {
      await insertEntry(tx, group, 'debit', 100);
      await insertEntry(tx, group, 'credit', 100);
      return 'committed';
    });
    expect(result).toBe('committed');
  });

  it('zero-sum trigger rejects an unbalanced txn_group at commit (§6.1)', async () => {
    const group = randomUUID();
    await expect(
      pg.transaction(async (tx) => {
        await insertEntry(tx, group, 'debit', 100);
        await insertEntry(tx, group, 'credit', 50); // signed sum = -100 + 50 = -50 ≠ 0
      }),
    ).rejects.toThrow(/unbalanced/i);
  });

  it('partial-unique idempotency index rejects a duplicate key, allows multiple NULLs (§6.2)', async () => {
    const key = `idem-${randomUUID()}`;
    await insertPaymentTx(1000, key);
    await expect(insertPaymentTx(1000, key)).rejects.toThrow(
      /payment_tx_idem_uq|unique|duplicate/i,
    );

    // NULL idempotency_key is exempt from the partial-unique index — multiple are allowed.
    await insertPaymentTx(1000);
    await expect(insertPaymentTx(1000)).resolves.toBeDefined();
  });

  it('positive-amount CHECK rejects non-positive amounts, accepts positive (§6.3)', async () => {
    await expect(insertPaymentTx(0)).rejects.toThrow(/payment_tx_amount_positive|check/i);
    await expect(insertPaymentTx(-100)).rejects.toThrow(/payment_tx_amount_positive|check/i);
    await expect(insertPaymentTx(1)).resolves.toBeDefined();
  });
});

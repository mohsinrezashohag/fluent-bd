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

interface Entry {
  accountCode: string;
  direction: 'debit' | 'credit';
  amountMinor: number;
  entryType: string;
  refType?: string;
  refId?: string;
  walletId?: string;
  createdAt?: Date;
}

describe('ReportingService — finance (PGlite)', () => {
  let pg: PGlite;
  let service: ReportingService;
  const accountIds = new Map<string, string>();

  const D1 = '2026-06-15'; // matched topup
  const D2 = '2026-06-16'; // unmatched paid settlement
  const D3 = '2026-06-17'; // orphan ledger topup
  const at = (day: string): Date => new Date(`${day}T10:00:00.000Z`);

  /** Post a balanced group in ONE statement so the deferred zero-sum trigger sees it whole. */
  async function postGroup(entries: Entry[]): Promise<string> {
    const groupId = randomUUID();
    const tuples: string[] = [];
    const params: unknown[] = [];
    let i = 1;
    for (const e of entries) {
      tuples.push(
        `($${i++},$${i++},$${i++},$${i++},$${i++},'BDT',$${i++},$${i++},$${i++},$${i++})`,
      );
      params.push(
        groupId,
        accountIds.get(e.accountCode),
        e.walletId ?? null,
        e.direction,
        e.amountMinor,
        e.entryType,
        e.refType ?? null,
        e.refId ?? null,
        e.createdAt ?? new Date(),
      );
    }
    await pg.query(
      `insert into ledger_entries
         (txn_group_id, account_id, wallet_id, direction, amount_minor, currency, entry_type, ref_type, ref_id, created_at)
       values ${tuples.join(',')}`,
      params,
    );
    return groupId;
  }

  async function paidTxn(amountMinor: number, settledAt: Date): Promise<string> {
    const r = await pg.query<{ id: string }>(
      `insert into payment_transactions (payer_type, payer_id, provider, amount_minor, currency, status, webhook_verified_at)
       values ('user',$1,'sslcommerz',$2,'BDT','paid',$3) returning id`,
      [randomUUID(), amountMinor, settledAt],
    );
    return r.rows[0]!.id;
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
      ['gateway_clearing', 'asset'],
      ['platform_revenue', 'revenue'],
      ['tutor_payable', 'liability'],
      ['promo', 'expense'],
    ] as [string, string][]) {
      const r = await pg.query<{ id: string }>(
        `insert into ledger_accounts (code, kind) values ($1,$2) returning id`,
        [code, kind],
      );
      accountIds.set(code, r.rows[0]!.id);
    }

    // D1: a matched topup — paid txn T1 + a ledger group crediting the wallet, ref_id = T1.
    const t1 = await paidTxn(20_000, at(D1));
    await postGroup([
      {
        accountCode: 'user_wallet',
        direction: 'credit',
        amountMinor: 20_000,
        entryType: 'topup',
        refType: 'payment_transaction',
        refId: t1,
        createdAt: at(D1),
      },
      {
        accountCode: 'gateway_clearing',
        direction: 'debit',
        amountMinor: 20_000,
        entryType: 'topup',
        refType: 'payment_transaction',
        refId: t1,
        createdAt: at(D1),
      },
    ]);

    // A lesson charge (date irrelevant to reconciliation) — exercises multiple accounts.
    await postGroup([
      {
        accountCode: 'user_wallet',
        direction: 'debit',
        amountMinor: 10_000,
        entryType: 'lesson_spend',
        refType: 'session',
        refId: randomUUID(),
      },
      {
        accountCode: 'platform_revenue',
        direction: 'credit',
        amountMinor: 2_000,
        entryType: 'lesson_spend',
      },
      {
        accountCode: 'tutor_payable',
        direction: 'credit',
        amountMinor: 8_000,
        entryType: 'lesson_spend',
      },
    ]);

    // D2: a paid settlement with NO ledger topup → unrecorded.
    await paidTxn(5_000, at(D2));

    // D3: a ledger topup whose ref_id matches no paid txn → orphan.
    await postGroup([
      {
        accountCode: 'user_wallet',
        direction: 'credit',
        amountMinor: 3_000,
        entryType: 'topup',
        refType: 'payment_transaction',
        refId: randomUUID(),
        createdAt: at(D3),
      },
      {
        accountCode: 'gateway_clearing',
        direction: 'debit',
        amountMinor: 3_000,
        entryType: 'topup',
        refType: 'payment_transaction',
        refId: randomUUID(),
        createdAt: at(D3),
      },
    ]);

    const db = drizzle(pg, { schema, casing: 'snake_case' }) as unknown as DrizzleDB;
    service = new ReportingService(new FinanceRepository(db), new MetricsRepository(db));
  });

  afterAll(async () => {
    await pg.close();
  });

  it('derives each account balance from the signed sum and proves the ledger nets to zero', async () => {
    const { accounts, integrity } = await service.ledgerAccounts();
    const byCode = new Map(accounts.filter((a) => a.currency === 'BDT').map((a) => [a.code, a]));

    expect(byCode.get('user_wallet')!.balanceMinor).toBe(13_000); // 20000 - 10000 + 3000
    expect(byCode.get('gateway_clearing')!.balanceMinor).toBe(-23_000); // -20000 - 3000
    expect(byCode.get('platform_revenue')!.balanceMinor).toBe(2_000);
    expect(byCode.get('tutor_payable')!.balanceMinor).toBe(8_000);

    // promo has no entries — present (LEFT JOIN), zero balance, null currency.
    const promo = accounts.find((a) => a.code === 'promo');
    expect(promo).toBeDefined();
    expect(promo!.balanceMinor).toBe(0);

    const bdt = integrity.find((r) => r.currency === 'BDT')!;
    expect(bdt.sumMinor).toBe(0);
    expect(bdt.balanced).toBe(true);
  });

  it('reconciles a matched settlement to zero discrepancy', async () => {
    const view = await service.reconciliation(D1);
    expect(view.date).toBe(D1);
    const bdt = view.currencies.find((c) => c.currency === 'BDT')!;
    expect(bdt.gateway).toEqual({ paidCount: 1, paidMinor: 20_000 });
    expect(bdt.ledger).toEqual({ topupCount: 1, topupMinor: 20_000 });
    expect(bdt.discrepancyMinor).toBe(0);
    expect(bdt.reconciled).toBe(true);
    expect(view.discrepancies).toHaveLength(0);
  });

  it('flags a paid settlement with no ledger entry (unrecorded_settlement)', async () => {
    const view = await service.reconciliation(D2);
    const bdt = view.currencies.find((c) => c.currency === 'BDT')!;
    expect(bdt.discrepancyMinor).toBe(5_000); // paid 5000, ledger 0
    expect(bdt.reconciled).toBe(false);
    expect(view.discrepancies).toEqual([
      expect.objectContaining({
        kind: 'unrecorded_settlement',
        amountMinor: 5_000,
        currency: 'BDT',
      }),
    ]);
  });

  it('flags a ledger topup with no matching settlement (orphan_ledger_topup)', async () => {
    const view = await service.reconciliation(D3);
    const bdt = view.currencies.find((c) => c.currency === 'BDT')!;
    expect(bdt.discrepancyMinor).toBe(-3_000); // paid 0, ledger 3000
    expect(bdt.reconciled).toBe(false);
    expect(view.discrepancies).toEqual([
      expect.objectContaining({ kind: 'orphan_ledger_topup', amountMinor: 3_000, currency: 'BDT' }),
    ]);
  });

  it('returns an empty, reconciled view for a quiet day', async () => {
    const view = await service.reconciliation('2026-01-01');
    expect(view.currencies).toHaveLength(0);
    expect(view.discrepancies).toHaveLength(0);
  });

  it('rejects a malformed date (400)', async () => {
    await expect(service.reconciliation('15-06-2026')).rejects.toMatchObject({
      response: { code: 'invalid_date' },
    });
    await expect(service.reconciliation('2026-02-30')).rejects.toMatchObject({
      response: { code: 'invalid_date' },
    });
  });
});

import {
  BadRequestException,
  Inject,
  Injectable,
  InternalServerErrorException,
} from '@nestjs/common';
import { eq, inArray, sql } from 'drizzle-orm';
import { randomUUID } from 'node:crypto';
import { DRIZZLE } from '../database/database.tokens';
import type { DrizzleDB, DrizzleTx } from '../database/drizzle.types';
import { ledgerAccounts, ledgerEntries, wallets } from '../database/schema';

/** Extra writes to run inside the post's transaction (e.g. consume an entitlement, book an
 *  earning) so they are atomic with the ledger group and skipped on an idempotent replay. */
export type OnPosted = (tx: DrizzleTx, txnGroupId: string) => Promise<void>;

export type LedgerEntryRow = typeof ledgerEntries.$inferSelect;

export interface LedgerEntryInput {
  /** Seeded ledger account code, e.g. `gateway_clearing`, `user_wallet`. */
  accountCode: string;
  direction: 'debit' | 'credit';
  /** Positive integer minor units; the direction carries the sign (CLAUDE.md §6.3). */
  amountMinor: number;
  /** Set for entries that move a user wallet — its cached balance is updated from this entry. */
  walletId?: string;
  entryType: string;
  refType?: string;
  refId?: string;
}

export interface PostBalancedGroupInput {
  /** Idempotency-Key — a repeated key returns the original group, never double-posts (§6.2). */
  idempotencyKey: string;
  currency: string;
  entries: LedgerEntryInput[];
}

export interface PostedGroup {
  txnGroupId: string;
  /** True when the key was already used — the original group is returned unchanged. */
  idempotent: boolean;
  entries: LedgerEntryRow[];
}

/**
 * THE primary balanced-group enforcer for the double-entry ledger (CLAUDE.md §6 / TD §2.11).
 *
 * Guarantees, all within ONE database transaction:
 *  - entries net to zero (signed: credit +, debit −) — checked here BEFORE the transaction; the
 *    deferred DB trigger `ledger_entries_balanced` is the backstop, not the primary check;
 *  - idempotency via the partial-unique `ledger_entries_idem_uq` — a repeated Idempotency-Key
 *    returns the original group and never double-posts;
 *  - wallet `balance_cached_minor` is updated from the entries by an atomic SQL increment in the
 *    same transaction — it is NEVER mutated directly anywhere else.
 */
@Injectable()
export class LedgerPostingService {
  constructor(@Inject(DRIZZLE) private readonly db: DrizzleDB) {}

  async post(input: PostBalancedGroupInput, onPosted?: OnPosted): Promise<PostedGroup> {
    this.validate(input);

    const accountIdByCode = await this.resolveAccounts(input.entries.map((e) => e.accountCode));
    const txnGroupId = randomUUID();

    const rows = input.entries.map((entry, index) => ({
      txnGroupId,
      accountId: accountIdByCode.get(entry.accountCode)!,
      walletId: entry.walletId ?? null,
      direction: entry.direction,
      amountMinor: entry.amountMinor,
      currency: input.currency,
      entryType: entry.entryType,
      refType: entry.refType ?? null,
      refId: entry.refId ?? null,
      // The key rides on exactly one entry — the partial-unique index makes the whole group idempotent.
      idempotencyKey: index === 0 ? input.idempotencyKey : null,
    }));

    try {
      const inserted = await this.db.transaction(async (tx) => {
        const created = await tx.insert(ledgerEntries).values(rows).returning();
        for (const entry of input.entries) {
          if (!entry.walletId) continue;
          const delta = entry.direction === 'credit' ? entry.amountMinor : -entry.amountMinor;
          await tx
            .update(wallets)
            .set({ balanceCachedMinor: sql`${wallets.balanceCachedMinor} + ${delta}` })
            .where(eq(wallets.id, entry.walletId));
        }
        // Side-effects atomic with the ledger group: on an idempotent replay the insert above
        // throws and this never runs, so they are applied exactly once.
        if (onPosted) await onPosted(tx, txnGroupId);
        return created;
        // COMMIT here fires the deferred zero-sum trigger as a backstop.
      });
      return { txnGroupId, idempotent: false, entries: inserted };
    } catch (error) {
      if (isUniqueViolation(error)) {
        const existing = await this.findGroupByIdempotencyKey(input.idempotencyKey);
        if (existing) return { ...existing, idempotent: true };
      }
      throw error;
    }
  }

  private validate(input: PostBalancedGroupInput): void {
    if (!input.idempotencyKey) {
      throw new BadRequestException({
        code: 'idempotency_key_required',
        message: 'Idempotency-Key is required.',
      });
    }
    if (input.entries.length < 2) {
      throw new BadRequestException({
        code: 'ledger_invalid',
        message: 'A balanced group needs at least two entries.',
      });
    }

    let signedSum = 0;
    for (const entry of input.entries) {
      if (!Number.isInteger(entry.amountMinor) || entry.amountMinor <= 0) {
        throw new BadRequestException({
          code: 'ledger_invalid_amount',
          message: 'Every entry amount must be a positive integer (minor units).',
        });
      }
      signedSum += entry.direction === 'credit' ? entry.amountMinor : -entry.amountMinor;
    }
    if (signedSum !== 0) {
      throw new BadRequestException({
        code: 'ledger_unbalanced',
        message: `txn_group does not net to zero (sum=${signedSum}).`,
      });
    }
  }

  private async resolveAccounts(codes: string[]): Promise<Map<string, string>> {
    const unique = [...new Set(codes)];
    const rows = await this.db
      .select({ id: ledgerAccounts.id, code: ledgerAccounts.code })
      .from(ledgerAccounts)
      .where(inArray(ledgerAccounts.code, unique));
    const byCode = new Map(rows.map((r) => [r.code, r.id]));
    for (const code of unique) {
      if (!byCode.has(code)) {
        throw new InternalServerErrorException({
          code: 'ledger_account_missing',
          message: `Ledger account "${code}" is not seeded. Run pnpm db:seed.`,
        });
      }
    }
    return byCode;
  }

  private async findGroupByIdempotencyKey(
    key: string,
  ): Promise<{ txnGroupId: string; entries: LedgerEntryRow[] } | null> {
    const [marker] = await this.db
      .select({ txnGroupId: ledgerEntries.txnGroupId })
      .from(ledgerEntries)
      .where(eq(ledgerEntries.idempotencyKey, key))
      .limit(1);
    if (!marker) return null;

    const entries = await this.db
      .select()
      .from(ledgerEntries)
      .where(eq(ledgerEntries.txnGroupId, marker.txnGroupId));
    return { txnGroupId: marker.txnGroupId, entries };
  }
}

/** Detects a Postgres unique-violation (SQLSTATE 23505), walking the error `cause` chain because
 *  Drizzle wraps driver errors. Matches by code or message for node-postgres and PGlite alike. */
function isUniqueViolation(error: unknown): boolean {
  let current: unknown = error;
  for (let depth = 0; depth < 5 && current && typeof current === 'object'; depth += 1) {
    const e = current as { code?: unknown; message?: unknown; cause?: unknown };
    if (e.code === '23505') return true;
    if (typeof e.message === 'string' && /duplicate key value|unique constraint/i.test(e.message)) {
      return true;
    }
    current = e.cause;
  }
  return false;
}

import { Inject, Injectable } from '@nestjs/common';
import { and, desc, eq, inArray, isNull, lt, or } from 'drizzle-orm';
import { DRIZZLE } from '../database/database.tokens';
import type { DrizzleDB } from '../database/drizzle.types';
import { ledgerEntries, wallets } from '../database/schema';

export type WalletRow = typeof wallets.$inferSelect;
export type LedgerEntryRow = typeof ledgerEntries.$inferSelect;

export interface LedgerPage {
  entries: LedgerEntryRow[];
  nextCursor: string | null;
}

/** Data access for a learner's money wallet + its ledger. Within the payments context (§7). */
@Injectable()
export class WalletsRepository {
  constructor(@Inject(DRIZZLE) private readonly db: DrizzleDB) {}

  async findByOwnerAndCurrency(ownerUserId: string, currency: string): Promise<WalletRow | null> {
    const [row] = await this.db
      .select()
      .from(wallets)
      .where(
        and(
          eq(wallets.ownerUserId, ownerUserId),
          eq(wallets.currency, currency),
          isNull(wallets.deletedAt),
        ),
      )
      .limit(1);
    return row ?? null;
  }

  async listByOwner(ownerUserId: string): Promise<WalletRow[]> {
    return this.db
      .select()
      .from(wallets)
      .where(and(eq(wallets.ownerUserId, ownerUserId), isNull(wallets.deletedAt)));
  }

  /** Find or create the owner's wallet for a currency (unique on owner+currency, race-safe). */
  async findOrCreate(ownerUserId: string, currency: string): Promise<WalletRow> {
    const existing = await this.findByOwnerAndCurrency(ownerUserId, currency);
    if (existing) return existing;

    const [created] = await this.db
      .insert(wallets)
      .values({ ownerUserId, currency, balanceCachedMinor: 0 })
      .onConflictDoNothing({ target: [wallets.ownerUserId, wallets.currency] })
      .returning();
    return created ?? (await this.findByOwnerAndCurrency(ownerUserId, currency))!;
  }

  /** Cursor-paginated ledger for all of the owner's wallets, newest first (CLAUDE.md §9). */
  async listLedger(ownerUserId: string, limit: number, cursor: string | null): Promise<LedgerPage> {
    const ownerWallets = await this.listByOwner(ownerUserId);
    if (ownerWallets.length === 0) return { entries: [], nextCursor: null };

    const walletIds = ownerWallets.map((w) => w.id);
    const decoded = cursor ? decodeCursor(cursor) : null;
    const keyset = decoded
      ? or(
          lt(ledgerEntries.createdAt, decoded.createdAt),
          and(eq(ledgerEntries.createdAt, decoded.createdAt), lt(ledgerEntries.id, decoded.id)),
        )
      : undefined;

    const rows = await this.db
      .select()
      .from(ledgerEntries)
      .where(and(inArray(ledgerEntries.walletId, walletIds), keyset))
      .orderBy(desc(ledgerEntries.createdAt), desc(ledgerEntries.id))
      .limit(limit + 1);

    const hasMore = rows.length > limit;
    const page = hasMore ? rows.slice(0, limit) : rows;
    const last = page.at(-1);
    const nextCursor = hasMore && last ? encodeCursor(last.createdAt, last.id) : null;
    return { entries: page, nextCursor };
  }
}

function encodeCursor(createdAt: Date, id: string): string {
  return Buffer.from(`${createdAt.toISOString()}|${id}`).toString('base64url');
}

function decodeCursor(cursor: string): { createdAt: Date; id: string } | null {
  try {
    const [createdAt, id] = Buffer.from(cursor, 'base64url').toString('utf8').split('|');
    if (!createdAt || !id) return null;
    const date = new Date(createdAt);
    if (Number.isNaN(date.getTime())) return null;
    return { createdAt: date, id };
  } catch {
    return null;
  }
}

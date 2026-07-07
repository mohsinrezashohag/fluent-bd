import type { NodePgDatabase } from 'drizzle-orm/node-postgres';
import * as schema from './schema';
import {
  languages,
  ledgerAccounts,
  markets,
  paymentMethods,
  products,
  skillLevels,
  tracks,
} from './schema';

/**
 * Idempotent baseline seed for local dev. Every insert upserts on a natural key (or a fixed UUID
 * for products, which have no natural key), so running it repeatedly never duplicates rows. This is
 * NOT a money movement — it only creates the catalogue + the ledger_accounts that every money flow
 * posts against (CLAUDE.md §6). No ledger entries are written here.
 */
type Db = NodePgDatabase<typeof schema>;

// Fixed UUIDs for the seed products (products carry no natural unique key), so re-running upserts
// on the primary key instead of inserting a new row each time.
const PRODUCT_PAYG_ID = '00000000-0000-4000-8000-000000000001';
const PRODUCT_PASS_ID = '00000000-0000-4000-8000-000000000002';

export async function seed(db: Db): Promise<void> {
  // 1. Languages (natural key: code).
  const enId = await upsertLanguage(db, 'en', 'English');
  const bnId = await upsertLanguage(db, 'bn', 'Bangla');

  // 2. Market: Bangladesh (natural key: code), default language Bangla.
  const bdId = await upsertMarket(db, {
    code: 'BD',
    name: 'Bangladesh',
    currency: 'BDT',
    defaultLanguageId: bnId,
  });

  // 3. Tracks (natural key: code + language_id). Content language is English.
  await upsertTrack(db, {
    code: 'ielts',
    name: 'IELTS',
    languageId: enId,
    description: 'IELTS speaking practice',
  });
  await upsertTrack(db, {
    code: 'general',
    name: 'General English',
    languageId: enId,
    description: 'General conversation practice',
  });

  // 4. Skill levels (natural key: code) — CEFR A1…C2.
  const cefr: ReadonlyArray<readonly [string, string]> = [
    ['A1', 'Beginner'],
    ['A2', 'Elementary'],
    ['B1', 'Intermediate'],
    ['B2', 'Upper-Intermediate'],
    ['C1', 'Advanced'],
    ['C2', 'Proficient'],
  ];
  for (let i = 0; i < cefr.length; i += 1) {
    const [code, label] = cefr[i]!;
    await upsertSkillLevel(db, { code, label, sortOrder: i + 1 });
  }

  // 5. BD payment methods (natural key: market_id + code).
  const methods: ReadonlyArray<readonly [string, string]> = [
    ['bkash', 'bkash'],
    ['nagad', 'nagad'],
    ['rocket', 'rocket'],
    ['card', 'sslcommerz'],
  ];
  for (const [code, provider] of methods) {
    await upsertPaymentMethod(db, { marketId: bdId, code, provider });
  }

  // 6. Products (fixed UUID keys). Prices are BDT minor units (poisha) — integer, never float (§6.3).
  await upsertProduct(db, {
    id: PRODUCT_PAYG_ID,
    type: 'payg',
    marketId: bdId,
    languageId: enId,
    trackId: null,
    minutes: 60,
    priceMinor: 20000, // 200.00 BDT
    currency: 'BDT',
    period: null,
  });
  await upsertProduct(db, {
    id: PRODUCT_PASS_ID,
    type: 'pass',
    marketId: bdId,
    languageId: enId,
    trackId: null,
    minutes: null,
    priceMinor: 99900, // 999.00 BDT
    currency: 'BDT',
    period: '30d',
  });

  // 7. Ledger accounts (natural key: code) — required before any money flow can post (§6.1).
  const accounts: ReadonlyArray<readonly [string, string]> = [
    ['user_wallet', 'liability'], // we owe learners their cached balance
    ['platform_revenue', 'revenue'],
    ['tutor_payable', 'liability'], // we owe tutors their net earnings
    ['gateway_clearing', 'asset'], // money in transit at the collection gateway
    ['tax_payable', 'liability'],
    ['promo', 'expense'], // promo/bonus credits granted by the platform
  ];
  for (const [code, kind] of accounts) {
    await upsertLedgerAccount(db, code, kind);
  }
}

async function upsertLanguage(db: Db, code: string, name: string): Promise<string> {
  const [row] = await db
    .insert(languages)
    .values({ code, name, isActive: true })
    .onConflictDoUpdate({ target: languages.code, set: { name, isActive: true } })
    .returning({ id: languages.id });
  return row!.id;
}

interface MarketInput {
  code: string;
  name: string;
  currency: string;
  defaultLanguageId: string;
}

async function upsertMarket(db: Db, v: MarketInput): Promise<string> {
  const [row] = await db
    .insert(markets)
    .values({ ...v, isActive: true })
    .onConflictDoUpdate({
      target: markets.code,
      set: {
        name: v.name,
        currency: v.currency,
        defaultLanguageId: v.defaultLanguageId,
        isActive: true,
      },
    })
    .returning({ id: markets.id });
  return row!.id;
}

interface TrackInput {
  code: string;
  name: string;
  languageId: string;
  description: string;
}

async function upsertTrack(db: Db, v: TrackInput): Promise<void> {
  await db
    .insert(tracks)
    .values({ ...v, status: 'active' })
    .onConflictDoUpdate({
      target: [tracks.code, tracks.languageId],
      set: { name: v.name, description: v.description, status: 'active' },
    });
}

interface SkillLevelInput {
  code: string;
  label: string;
  sortOrder: number;
}

async function upsertSkillLevel(db: Db, v: SkillLevelInput): Promise<void> {
  await db
    .insert(skillLevels)
    .values(v)
    .onConflictDoUpdate({
      target: skillLevels.code,
      set: { label: v.label, sortOrder: v.sortOrder },
    });
}

interface PaymentMethodInput {
  marketId: string;
  code: string;
  provider: string;
}

async function upsertPaymentMethod(db: Db, v: PaymentMethodInput): Promise<void> {
  await db
    .insert(paymentMethods)
    .values({ ...v, isActive: true })
    .onConflictDoUpdate({
      target: [paymentMethods.marketId, paymentMethods.code],
      set: { provider: v.provider, isActive: true },
    });
}

interface ProductInput {
  id: string;
  type: 'payg' | 'pass' | 'bundle';
  marketId: string;
  languageId: string;
  trackId: string | null;
  minutes: number | null;
  priceMinor: number;
  currency: string;
  period: string | null;
}

async function upsertProduct(db: Db, v: ProductInput): Promise<void> {
  await db
    .insert(products)
    .values(v)
    .onConflictDoUpdate({
      target: products.id,
      set: {
        type: v.type,
        marketId: v.marketId,
        languageId: v.languageId,
        trackId: v.trackId,
        minutes: v.minutes,
        priceMinor: v.priceMinor,
        currency: v.currency,
        period: v.period,
        isActive: true,
      },
    });
}

async function upsertLedgerAccount(db: Db, code: string, kind: string): Promise<void> {
  await db
    .insert(ledgerAccounts)
    .values({ code, kind })
    .onConflictDoUpdate({ target: ledgerAccounts.code, set: { kind } });
}

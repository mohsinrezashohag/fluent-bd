// Catalogue context — languages, markets, tracks, goals, accents, skill_levels, products,
// payment_methods, market_provider_config (CLAUDE.md §4; TD §2.1). Catalogue is data, not code:
// new tracks/markets/languages are INSERTs, not deploys (CLAUDE.md §8 / TD §0.1).
import { sql } from 'drizzle-orm';
import {
  boolean,
  index,
  integer,
  jsonb,
  pgEnum,
  pgTable,
  text,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { auditColumns } from './_shared/columns';

export const productTypeEnum = pgEnum('product_type', ['payg', 'pass', 'bundle']);
export const trackStatusEnum = pgEnum('track_status', ['draft', 'active', 'archived']);
// Per-market provider capabilities (TD §1.4). stt/llm/tts are Stage-2 (AI) slots — kept here so
// enabling them later is data, not a migration (CLAUDE.md §2).
export const providerCapabilityEnum = pgEnum('provider_capability', [
  'payment',
  'disbursement',
  'stt',
  'llm',
  'tts',
  'sms',
  'media',
]);

export const languages = pgTable(
  'languages',
  {
    ...auditColumns,
    code: text('code').notNull(), // ISO 639-1, e.g. en, bn
    name: text('name').notNull(),
    isActive: boolean('is_active').notNull().default(true),
  },
  (t) => [uniqueIndex('languages_code_uq').on(t.code)],
);

export const markets = pgTable(
  'markets',
  {
    ...auditColumns,
    code: text('code').notNull(), // BD, IN…
    name: text('name').notNull(),
    currency: text('currency').notNull(), // ISO 4217, e.g. BDT — data per row, never hardcoded (§8)
    defaultLanguageId: uuid('default_language_id')
      .notNull()
      .references(() => languages.id), // within catalogue
    isActive: boolean('is_active').notNull().default(true),
  },
  (t) => [uniqueIndex('markets_code_uq').on(t.code)],
);

export const tracks = pgTable(
  'tracks',
  {
    ...auditColumns,
    code: text('code').notNull(), // ielts, job, kids, migrant, general…
    name: text('name').notNull(),
    languageId: uuid('language_id')
      .notNull()
      .references(() => languages.id), // content carries language_id (§8)
    description: text('description'),
    status: trackStatusEnum('status').notNull().default('active'),
  },
  (t) => [uniqueIndex('tracks_code_language_uq').on(t.code, t.languageId)],
);

export const goals = pgTable(
  'goals',
  {
    ...auditColumns,
    code: text('code').notNull(),
    label: text('label').notNull(),
  },
  (t) => [uniqueIndex('goals_code_uq').on(t.code)],
);

export const accents = pgTable(
  'accents',
  {
    ...auditColumns,
    code: text('code').notNull(),
    label: text('label').notNull(),
  },
  (t) => [uniqueIndex('accents_code_uq').on(t.code)],
);

export const skillLevels = pgTable(
  'skill_levels',
  {
    ...auditColumns,
    code: text('code').notNull(), // A1…C2
    label: text('label').notNull(),
    sortOrder: integer('sort_order').notNull().default(0),
  },
  (t) => [uniqueIndex('skill_levels_code_uq').on(t.code)],
);

export const products = pgTable(
  'products',
  {
    ...auditColumns,
    type: productTypeEnum('type').notNull(),
    trackId: uuid('track_id').references(() => tracks.id), // within catalogue, optional
    marketId: uuid('market_id')
      .notNull()
      .references(() => markets.id), // money row carries market_id (§8)
    languageId: uuid('language_id')
      .notNull()
      .references(() => languages.id),
    minutes: integer('minutes'), // for payg/pass grants
    priceMinor: integer('price_minor').notNull(), // money: integer minor units, never float (§6)
    currency: text('currency').notNull(), // ISO 4217 (§8)
    period: text('period'), // pass duration, e.g. '30d'
    taxRateBp: integer('tax_rate_bp'), // tax rate in basis points (exact, no float) for invoiced markets
    isActive: boolean('is_active').notNull().default(true),
  },
  (t) => [index('products_market_idx').on(t.marketId), index('products_track_idx').on(t.trackId)],
);

export const paymentMethods = pgTable(
  'payment_methods',
  {
    ...auditColumns,
    marketId: uuid('market_id')
      .notNull()
      .references(() => markets.id),
    code: text('code').notNull(), // bkash, nagad, rocket, card
    provider: text('provider').notNull(),
    isActive: boolean('is_active').notNull().default(true),
  },
  (t) => [uniqueIndex('payment_methods_market_code_uq').on(t.marketId, t.code)],
);

export const marketProviderConfig = pgTable(
  'market_provider_config',
  {
    ...auditColumns,
    marketId: uuid('market_id')
      .notNull()
      .references(() => markets.id),
    capability: providerCapabilityEnum('capability').notNull(),
    adapter: text('adapter').notNull(),
    config: jsonb('config')
      .notNull()
      .default(sql`'{}'::jsonb`),
  },
  (t) => [uniqueIndex('market_provider_config_market_capability_uq').on(t.marketId, t.capability)],
);

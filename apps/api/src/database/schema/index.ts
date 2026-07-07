/**
 * Aggregated Drizzle schema (the barrel drizzle-kit and the runtime client read).
 *
 * Each bounded context owns one module here and contributes its tables (CLAUDE.md §4/§7). A
 * context may reference another ONLY via its public service or a domain event — NEVER via a
 * cross-context foreign key. All modules are intentionally empty until the first tables land.
 */
export * from './identity';
export * from './catalogue';
export * from './curriculum';
export * from './matching';
export * from './sessions';
export * from './payments';
export * from './payouts';
export * from './engagement';
export * from './b2b';
export * from './platform';
export * from './reporting';

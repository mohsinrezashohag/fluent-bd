/** DI token for the typed Drizzle client (inject with `@Inject(DRIZZLE)`). */
export const DRIZZLE = Symbol('DRIZZLE');

/** DI token for the underlying pg connection Pool (used for health pings + lifecycle). */
export const PG_POOL = Symbol('PG_POOL');

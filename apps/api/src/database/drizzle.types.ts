import type { NodePgDatabase } from 'drizzle-orm/node-postgres';
import * as schema from './schema';

/** The typed Drizzle client for the whole app. Grows automatically as tables are added to the
 *  schema barrel (CLAUDE.md §4). Inject via the `DRIZZLE` token. */
export type DrizzleDB = NodePgDatabase<typeof schema>;

/** The transaction handle passed to `db.transaction(async (tx) => …)` — used by callbacks that
 *  must run additional writes inside a ledger post's transaction (e.g. consuming an entitlement). */
export type DrizzleTx = Parameters<Parameters<DrizzleDB['transaction']>[0]>[0];

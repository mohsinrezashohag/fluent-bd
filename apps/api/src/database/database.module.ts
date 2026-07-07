import { Global, Logger, Module, type Provider } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { drizzle } from 'drizzle-orm/node-postgres';
import { Pool } from 'pg';
import * as schema from './schema';
import { DRIZZLE, PG_POOL } from './database.tokens';
import { DatabaseService } from './database.service';

const poolProvider: Provider = {
  provide: PG_POOL,
  inject: [ConfigService],
  useFactory: (config: ConfigService): Pool => {
    const connectionString = config.getOrThrow<string>('database.url');
    // Lazy pool: no connection is opened until the first query, so the app boots even if the DB
    // is briefly unavailable; /health surfaces connectivity via DatabaseService.ping().
    const pool = new Pool({ connectionString, connectionTimeoutMillis: 5000 });
    // Always handle idle-client errors so a dropped backend connection can't crash the process.
    const logger = new Logger('DatabasePool');
    pool.on('error', (err) => logger.error(`Idle client error: ${err.message}`));
    return pool;
  },
};

const drizzleProvider: Provider = {
  provide: DRIZZLE,
  inject: [PG_POOL],
  // camelCase columns map to snake_case in Postgres, matching drizzle.config.ts (CLAUDE.md §8).
  useFactory: (pool: Pool) => drizzle(pool, { schema, casing: 'snake_case' }),
};

/**
 * Global database layer (CLAUDE.md §8). Exposes the typed Drizzle client (`DRIZZLE`), the raw
 * pool (`PG_POOL`), and `DatabaseService`. Bounded-context modules inject `DRIZZLE` to query
 * their OWN tables — never another context's (CLAUDE.md §7).
 */
@Global()
@Module({
  providers: [poolProvider, drizzleProvider, DatabaseService],
  exports: [DRIZZLE, PG_POOL, DatabaseService],
})
export class DatabaseModule {}

import { Inject, Injectable, Logger, type OnModuleDestroy } from '@nestjs/common';
import { Pool } from 'pg';
import { DRIZZLE, PG_POOL } from './database.tokens';
import type { DrizzleDB } from './drizzle.types';

/**
 * Thin wrapper over the connection pool + Drizzle client. Owns the pool lifecycle (closes it on
 * shutdown) and exposes a lightweight connectivity `ping()` used by the health endpoint.
 */
@Injectable()
export class DatabaseService implements OnModuleDestroy {
  private readonly logger = new Logger(DatabaseService.name);

  constructor(
    @Inject(PG_POOL) private readonly pool: Pool,
    @Inject(DRIZZLE) public readonly db: DrizzleDB,
  ) {}

  /** Returns true if a trivial query round-trips; never throws (so /health stays responsive). */
  async ping(): Promise<boolean> {
    try {
      await this.pool.query('SELECT 1');
      return true;
    } catch (error) {
      this.logger.warn(
        `Database ping failed: ${error instanceof Error ? error.message : String(error)}`,
      );
      return false;
    }
  }

  async onModuleDestroy(): Promise<void> {
    await this.pool.end();
  }
}

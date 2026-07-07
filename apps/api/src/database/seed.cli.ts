import 'dotenv/config';
import { drizzle } from 'drizzle-orm/node-postgres';
import { Pool } from 'pg';
import * as schema from './schema';
import { seed } from './seed';

/** CLI entrypoint for `pnpm db:seed` — loads apps/api/.env, connects, runs the idempotent seed. */
async function main(): Promise<void> {
  const connectionString = process.env.DATABASE_URL;
  if (!connectionString) {
    throw new Error(
      'DATABASE_URL is required for db:seed. Set it in apps/api/.env (see .env.example).',
    );
  }

  const pool = new Pool({ connectionString });
  const db = drizzle(pool, { schema, casing: 'snake_case' });
  try {
    await seed(db);
    console.log('✓ seed complete (idempotent — safe to re-run)');
  } finally {
    await pool.end();
  }
}

main().catch((error) => {
  console.error('✗ seed failed:', error);
  process.exit(1);
});

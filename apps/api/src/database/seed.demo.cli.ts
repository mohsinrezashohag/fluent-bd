import 'dotenv/config';
import { drizzle } from 'drizzle-orm/node-postgres';
import { Pool } from 'pg';
import * as schema from './schema';
import { seedDemo } from './seed.demo';

/**
 * CLI entrypoint for `pnpm db:seed:demo` — loads apps/api/.env, connects, runs the idempotent DEMO
 * seed (a realistic, interconnected dataset for manual testing). Separate from `db:seed`; never run
 * against production. Mirrors seed.cli.ts.
 */
async function main(): Promise<void> {
  const connectionString = process.env.DATABASE_URL;
  if (!connectionString) {
    throw new Error(
      'DATABASE_URL is required for db:seed:demo. Set it in apps/api/.env (see .env.example).',
    );
  }

  const pool = new Pool({ connectionString });
  const db = drizzle(pool, { schema, casing: 'snake_case' });
  try {
    await seedDemo(db);
    console.log('✓ demo seed complete (idempotent — safe to re-run)');
  } finally {
    await pool.end();
  }
}

main().catch((error) => {
  console.error('✗ demo seed failed:', error);
  process.exit(1);
});

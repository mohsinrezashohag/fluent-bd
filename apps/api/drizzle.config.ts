import 'dotenv/config';
import { defineConfig } from 'drizzle-kit';

// drizzle-kit runs as a standalone CLI (outside Nest), so it reads DATABASE_URL from the
// environment (.env loaded above) rather than from ConfigService.
const url = process.env.DATABASE_URL;
if (!url) {
  throw new Error(
    'DATABASE_URL is required for drizzle-kit. Set it in apps/api/.env (see .env.example).',
  );
}

export default defineConfig({
  dialect: 'postgresql',
  // Aggregated schema barrel; each bounded context contributes its tables (CLAUDE.md §4/§7).
  schema: './src/database/schema/index.ts',
  // Generated SQL migrations live at the repo root /db per CLAUDE.md §4 layout.
  out: '../../db/migrations',
  dbCredentials: { url },
  // camelCase columns in TS map to snake_case in Postgres (CLAUDE.md §8 conventions).
  casing: 'snake_case',
  strict: true,
  verbose: true,
});

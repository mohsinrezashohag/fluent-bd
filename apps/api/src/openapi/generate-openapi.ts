import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { buildOpenApiDocument } from './openapi-document';

/** Committed contract file at the repo root. This script lives at apps/api/dist/openapi/ at runtime. */
const SPEC_PATH = join(__dirname, '../../../../openapi/openapi.json');

/** Recursively sort object keys so the committed JSON is canonical and diffs are clean (array order kept). */
function canonicalise(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonicalise);
  if (value && typeof value === 'object') {
    const obj = value as Record<string, unknown>;
    return Object.fromEntries(
      Object.keys(obj)
        .sort()
        .map((key) => [key, canonicalise(obj[key])]),
    );
  }
  return value;
}

async function main(): Promise<void> {
  const document = await buildOpenApiDocument();
  const json = `${JSON.stringify(canonicalise(document), null, 2)}\n`;

  if (process.argv.includes('--check')) {
    let committed = '';
    try {
      committed = readFileSync(SPEC_PATH, 'utf8');
    } catch {
      committed = '';
    }
    if (committed !== json) {
      console.error(
        'OpenAPI spec is out of date with the code. Run `pnpm openapi` and commit openapi/openapi.json.',
      );
      process.exit(1);
    }
    console.log('OpenAPI spec is up to date.');
    return;
  }

  mkdirSync(dirname(SPEC_PATH), { recursive: true });
  writeFileSync(SPEC_PATH, json);
  console.log(`Wrote OpenAPI spec → ${SPEC_PATH}`);
}

main()
  .then(() => process.exit(0))
  .catch((error) => {
    console.error(error);
    process.exit(1);
  });

import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { buildOpenApiDocument } from './openapi-document';

/** Committed contract file at the repo root. This script lives at apps/api/dist/openapi/ at runtime. */
const SPEC_PATH = join(__dirname, '../../../../openapi/openapi.json');

/**
 * Recursively canonicalise the document so the committed JSON is byte-identical no matter what order
 * NestJS/Swagger discovered the modules in — which differs between the dev OS and the Linux CI runner
 * (filesystem readdir order). Object keys are sorted; arrays are ALSO sorted by their canonical JSON.
 * Every array in this OpenAPI 3 doc is an unordered set (tags, enum, required, parameters, security,
 * oneOf/anyOf/allOf…), so sorting is semantically safe and makes `--check` deterministic cross-platform.
 */
function canonicalise(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value
      .map(canonicalise)
      .map((item) => [JSON.stringify(item), item] as const)
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
      .map(([, item]) => item);
  }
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

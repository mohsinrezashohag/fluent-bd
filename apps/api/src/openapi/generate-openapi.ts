import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { buildOpenApiDocument } from './openapi-document';

/** Committed contract file at the repo root. This script lives at apps/api/dist/openapi/ at runtime. */
const SPEC_PATH = join(__dirname, '../../../../openapi/openapi.json');

/**
 * Recursively canonicalise the document so the committed JSON is byte-identical regardless of the OS
 * that generated it. NestJS/Swagger can emit keys/arrays in module-discovery order (which differs
 * between the dev box and the Linux CI runner), so we sort object keys AND arrays — every array in this
 * OpenAPI 3 doc is an unordered set (tags, enum, required, parameters, security, oneOf/anyOf/allOf…).
 * String values are LF-normalised too, so a CRLF source comment can never embed an OS-dependent `\r`.
 */
function canonicalise(value: unknown): unknown {
  if (typeof value === 'string') return value.replace(/\r\n?/g, '\n');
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

/** Normalise line endings so a comparison never fails purely on CRLF vs LF (git autocrlf / editors). */
function lf(text: string): string {
  return text.replace(/\r\n/g, '\n');
}

/**
 * On a `--check` mismatch, print WHERE the committed spec and the freshly generated one diverge — the
 * first ~15 differing lines (LF-normalised) with byte/line counts — so the CI log shows the exact
 * difference instead of a bare exit code.
 */
function reportDrift(committed: string, generated: string): void {
  console.error(
    'OpenAPI spec is out of date with the code. Run `pnpm openapi` and commit openapi/openapi.json + the generated client.',
  );
  const a = lf(committed).split('\n');
  const b = lf(generated).split('\n');
  console.error(`  committed: ${committed.length} bytes, ${a.length} lines`);
  console.error(`  generated: ${generated.length} bytes, ${b.length} lines`);
  const max = Math.max(a.length, b.length);
  let shown = 0;
  for (let i = 0; i < max && shown < 15; i++) {
    if (a[i] !== b[i]) {
      console.error(`  line ${i + 1}:`);
      console.error(`    - committed: ${JSON.stringify(a[i] ?? null)}`);
      console.error(`    + generated: ${JSON.stringify(b[i] ?? null)}`);
      shown++;
    }
  }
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
    // Compare on LF-normalised text so a stray CRLF (git autocrlf / an editor) never fails the check.
    if (lf(committed) !== lf(json)) {
      reportDrift(committed, json);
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

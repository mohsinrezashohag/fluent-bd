/**
 * Pull the machine-readable `code` out of an openapi-fetch error (the standard error envelope is
 * `{ error: { code, message, details? } }`, CLAUDE.md §9). Returns undefined when absent.
 */
export function errorCode(error: unknown): string | undefined {
  if (error && typeof error === 'object' && 'error' in error) {
    const inner = (error as { error?: unknown }).error;
    if (inner && typeof inner === 'object' && 'code' in inner) {
      const code = (inner as { code?: unknown }).code;
      return typeof code === 'string' ? code : undefined;
    }
  }
  return undefined;
}

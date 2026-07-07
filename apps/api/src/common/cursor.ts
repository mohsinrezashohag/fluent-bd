/**
 * Opaque keyset-pagination cursors (CLAUDE.md §9). A cursor base64url-encodes the sort-key parts of
 * the last row on a page; the next query resumes strictly after it. Parts must not contain `|`
 * (UUIDs, ISO timestamps, and numeric strings are safe).
 */
export function encodeCursor(parts: ReadonlyArray<string>): string {
  return Buffer.from(parts.join('|')).toString('base64url');
}

/** Decode a cursor into exactly `expectedParts` non-empty parts, or null if malformed. */
export function decodeCursor(cursor: string, expectedParts: number): string[] | null {
  try {
    const parts = Buffer.from(cursor, 'base64url').toString('utf8').split('|');
    if (parts.length !== expectedParts || parts.some((p) => p === '')) return null;
    return parts;
  } catch {
    return null;
  }
}

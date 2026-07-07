import { describe, expect, it } from 'vitest';
import { toCursorPage } from './cursor';

describe('toCursorPage', () => {
  it('maps data + next_cursor into a page', () => {
    const page = toCursorPage<{ id: string }>({
      data: { data: [{ id: 'a' }, { id: 'b' }], meta: { pagination: { next_cursor: 'cur1' } } },
    });
    expect(page.items).toEqual([{ id: 'a' }, { id: 'b' }]);
    expect(page.nextCursor).toBe('cur1');
  });

  it('defaults to an empty list and null cursor when meta is absent', () => {
    const page = toCursorPage<{ id: string }>({ data: { data: [] } });
    expect(page.items).toEqual([]);
    expect(page.nextCursor).toBeNull();
  });

  it('treats a null next_cursor as the last page', () => {
    const page = toCursorPage({ data: { data: [], meta: { pagination: { next_cursor: null } } } });
    expect(page.nextCursor).toBeNull();
  });

  it('throws on an error result', () => {
    expect(() => toCursorPage({ error: { code: 'forbidden' } })).toThrow();
  });

  it('throws when data is missing', () => {
    expect(() => toCursorPage({})).toThrow();
  });
});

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

  it('defaults to an empty list and null cursor', () => {
    const page = toCursorPage<{ id: string }>({ data: { data: [] } });
    expect(page.items).toEqual([]);
    expect(page.nextCursor).toBeNull();
  });

  it('throws on an error or empty result', () => {
    expect(() => toCursorPage({ error: { code: 'x' } })).toThrow();
    expect(() => toCursorPage({})).toThrow();
  });
});

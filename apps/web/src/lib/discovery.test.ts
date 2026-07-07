import { describe, expect, it } from 'vitest';
import { EMPTY_FILTERS, buildTutorsQuery } from './discovery';

describe('buildTutorsQuery', () => {
  it('omits everything when filters are empty and there is no cursor', () => {
    expect(buildTutorsQuery(EMPTY_FILTERS, null)).toEqual({});
  });

  it('includes cursor, online, and a deep filter object', () => {
    const q = buildTutorsQuery(
      { trackId: 't1', accentId: 'a1', minRating: '4', online: true },
      'cur',
    );
    expect(q.cursor).toBe('cur');
    expect(q.online).toBe('true');
    expect(q.filter).toEqual({ track: 't1', accent: 'a1', rating: '4' });
  });

  it('only includes the filter keys that are set', () => {
    const q = buildTutorsQuery({ ...EMPTY_FILTERS, trackId: 't1' }, null);
    expect(q.filter).toEqual({ track: 't1' });
    expect(q.online).toBeUndefined();
    expect(q.cursor).toBeUndefined();
  });
});

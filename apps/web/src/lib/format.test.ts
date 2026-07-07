import { describe, expect, it } from 'vitest';
import { formatDuration, formatMoney } from './format';

describe('formatMoney', () => {
  it('converts integer minor units to a major-unit currency string', () => {
    expect(formatMoney(800000, 'BDT')).toMatch(/8[.,\s]?000\.00/);
  });

  it('falls back to a plain 2-dp number when currency is null', () => {
    expect(formatMoney(12345, null)).toMatch(/123\.45/);
  });
});

describe('formatDuration', () => {
  it('renders whole seconds as mm:ss', () => {
    expect(formatDuration(0)).toBe('00:00');
    expect(formatDuration(65)).toBe('01:05');
    expect(formatDuration(3599)).toBe('59:59');
  });
});

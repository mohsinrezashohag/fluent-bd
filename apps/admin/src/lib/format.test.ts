import { describe, expect, it } from 'vitest';
import { formatMoney, formatPercent } from './format';

describe('formatMoney', () => {
  it('converts integer minor units to a major-unit currency string', () => {
    // 800000 minor = 8,000.00 major; assert the digits are present (locale separators vary).
    const out = formatMoney(800000, 'BDT');
    expect(out).toMatch(/8[.,\s]?000\.00/);
  });

  it('handles zero and negative amounts', () => {
    expect(formatMoney(0, 'BDT')).toMatch(/0\.00/);
    expect(formatMoney(-12345, 'BDT')).toMatch(/123\.45/);
    expect(formatMoney(-12345, 'BDT')).toMatch(/-/);
  });

  it('falls back to a plain 2-dp number when currency is null/absent', () => {
    expect(formatMoney(12345, null)).toMatch(/123\.45/);
    expect(formatMoney(100, undefined)).toMatch(/1\.00/);
  });

  it('degrades gracefully on an unknown currency code', () => {
    const out = formatMoney(100, 'ZZZ');
    expect(out).toContain('1.00');
    expect(out).toContain('ZZZ');
  });
});

describe('formatPercent', () => {
  it('renders a 0..1 ratio as a one-decimal percentage', () => {
    expect(formatPercent(0.4231)).toBe('42.3%');
    expect(formatPercent(0)).toBe('0.0%');
    expect(formatPercent(1)).toBe('100.0%');
  });
});

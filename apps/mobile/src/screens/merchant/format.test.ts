import { describe, expect, it } from 'vitest';
import { formatRupees, parseRupeesToPaise } from './format';

describe('merchant money input and display', () => {
  it.each([
    ['340', 34_000],
    ['340.5', 34_050],
    ['1,200.75', 120_075],
  ])('parses %s into integer paise', (input, expected) => {
    expect(parseRupeesToPaise(input)).toBe(expected);
  });

  it.each(['', '0', '-1', '1.234', '₹20', '1,2,3'])('rejects invalid amount %s', (input) => {
    expect(parseRupeesToPaise(input)).toBeNull();
  });

  it('formats paise without losing fractional values', () => {
    expect(formatRupees(120_075)).toBe('₹1,200.75');
    expect(formatRupees(34_000)).toBe('₹340');
  });
});

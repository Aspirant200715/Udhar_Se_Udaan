import { describe, expect, it } from 'vitest';
import { canTransition, formatINR, toPaise } from './index';

describe('money', () => {
  it('parses without floats', () => {
    expect(toPaise('340')).toBe(34000);
    expect(toPaise('₹1,200.75')).toBe(120075);
    expect(toPaise('0.1')).toBe(10);
  });
  it('rejects bad input', () => {
    expect(() => toPaise('-5')).toThrow();
    expect(() => toPaise('12.345')).toThrow();
    expect(() => toPaise('abc')).toThrow();
  });
  it('formats in Indian grouping', () => {
    expect(formatINR(34000)).toBe('₹340');
    expect(formatINR(12345678900)).toBe('₹12,34,56,789');
    expect(formatINR(120075)).toBe('₹1,200.75');
  });
});

describe('payment state machine', () => {
  it('allows only listed transitions', () => {
    expect(canTransition('CREATED', 'AUTHORIZED')).toBe(true);
    expect(canTransition('AUTHORIZED', 'SETTLED')).toBe(true);
    expect(canTransition('FAILED', 'AUTHORIZED')).toBe(false);
    expect(canTransition('SETTLED', 'REVERSED')).toBe(false);
  });
});

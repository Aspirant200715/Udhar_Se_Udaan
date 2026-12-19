import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';

vi.mock('expo-secure-store', () => ({}));
const { HI, KN } = await import('./strings');
const { translate } = await import('./index');

function sources(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return sources(path);
    return /\.tsx?$/.test(name) && !name.includes('.test.') && name !== 'strings.ts' ? [path] : [];
  });
}

/** Every literal passed to t('...') in the screens. */
function usedKeys(): string[] {
  const keys = new Set<string>();
  for (const file of [...sources(join(__dirname, '..')), join(__dirname, '..', '..', 'App.tsx')]) {
    const text = readFileSync(file, 'utf8');
    for (const m of text.matchAll(/\bt\(\s*(['"])((?:\\.|(?!\1).)*)\1/g)) keys.add(m[2]!.replace(/\\'/g, "'"));
  }
  return [...keys];
}
const placeholders = (s: string) => [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort();

describe('UI translations', () => {
  it('has a Hindi and a Kannada string for every text the screens use', () => {
    const missing = usedKeys().filter((k) => !(k in HI) || !(k in KN));
    expect(missing).toEqual([]);
  });

  it('keeps the same placeholders in every translation', () => {
    for (const dict of [HI, KN]) {
      for (const [key, value] of Object.entries(dict)) expect(placeholders(value), key).toEqual(placeholders(key));
    }
  });

  it('fills placeholders and falls back to English for unknown text', () => {
    expect(translate('hi', 'Hi, {name}', { name: 'Sunita' })).toBe('नमस्ते, Sunita');
    expect(translate('kn', 'Some new text')).toBe('Some new text');
    expect(translate('en', 'Pay {amount} to {shop}', { amount: '₹120', shop: 'Ganesh' })).toBe('Pay ₹120 to Ganesh');
  });
});

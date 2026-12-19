import { MAX_PAISE } from '@udaan/shared';

export function parseRupeesToPaise(input: string): number | null {
  const clean = input.trim();
  if (!/^(?:\d+|\d{1,2}(?:,\d{2})*,\d{3})(?:\.\d{1,2})?$/u.test(clean)) return null;
  const normalized = clean.replace(/,/gu, '');
  const [rupees, fraction = ''] = normalized.split('.');
  const paise = Number(rupees) * 100 + Number(fraction.padEnd(2, '0'));
  return Number.isSafeInteger(paise) && paise > 0 && paise <= MAX_PAISE ? paise : null;
}

export function formatRupees(paise: number): string {
  const rupees = Math.floor(paise / 100);
  const remainder = paise % 100;
  return `₹${rupees.toLocaleString('en-IN')}${remainder ? `.${String(remainder).padStart(2, '0')}` : ''}`;
}

export function formatDate(value: string | null): string {
  if (!value) return 'No activity yet';
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return 'No activity yet';
  return date.toLocaleDateString('en-IN', { day: 'numeric', month: 'short' });
}

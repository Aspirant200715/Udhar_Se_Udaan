// All money is integer paise. Never use floats for amounts.
export type Paise = number;

export const MAX_PAISE = 1_000_000_000; // ₹1 crore: far above any prototype amount, well inside Int32.

/** Parses "340", "340.5", "₹1,200.75" into paise without floating-point maths. */
export function toPaise(input: string): Paise {
  const clean = input.replace(/[₹,\s]/g, '');
  const m = /^(\d+)(?:\.(\d{1,2}))?$/.exec(clean);
  if (!m) throw new Error(`Invalid amount: ${input}`);
  const paise = Number(m[1]) * 100 + Number((m[2] ?? '').padEnd(2, '0'));
  assertPaise(paise);
  return paise;
}

export function assertPaise(v: number): asserts v is Paise {
  if (!Number.isSafeInteger(v) || v < 0 || v > MAX_PAISE) throw new Error(`Invalid paise value: ${v}`);
}

/** 34000 -> "₹340", 120075 -> "₹1,200.75" (Indian grouping). */
export function formatINR(paise: Paise): string {
  const neg = paise < 0;
  const abs = Math.abs(paise);
  const rupees = Math.floor(abs / 100).toString();
  const rest = abs % 100;
  const last3 = rupees.slice(-3);
  const head = rupees.slice(0, -3).replace(/\B(?=(\d{2})+(?!\d))/g, ',');
  const grouped = head ? `${head},${last3}` : last3;
  return `${neg ? '-' : ''}₹${grouped}${rest ? '.' + rest.toString().padStart(2, '0') : ''}`;
}

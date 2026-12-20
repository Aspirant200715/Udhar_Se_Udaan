import { LenderDecision } from '@udaan/shared';
import type { RepaymentFeatures } from '../intelligence/service';

// Simulated lender: deterministic rules over the khata features the customer consented to share.
// No real lender is called. Limits stay inside the ₹2,500–₹10,000 band.
export const LENDER_RULES_VERSION = 'simulated-lender-v2';
export const MIN_LIMIT_PAISE = 250_000;
export const MAX_LIMIT_PAISE = 1_000_000;
export const MIN_REPAID_TABS = 3;
export const MAX_OPEN_TAB_DAYS = 60;
export const MIN_ON_TIME_PCT = 60;
export const MAX_DISPUTES = 2;

export type LenderResult = {
  decision: LenderDecision;
  limitPaise: number;
  reasons: string[];
};

const rupees = (paise: number) => `₹${(paise / 100).toLocaleString('en-IN')}`;

export function simulateLender(khatas: RepaymentFeatures[]): LenderResult {
  const header = `Simulated lender (${LENDER_RULES_VERSION}); no real lender was contacted.`;
  const refer = (reason: string): LenderResult => ({ decision: LenderDecision.REFER, limitPaise: 0, reasons: [header, reason] });
  const decline = (reason: string): LenderResult => ({ decision: LenderDecision.DECLINED, limitPaise: 0, reasons: [header, reason] });

  if (khatas.length === 0) return refer('No khata history was found to assess.');

  const repaidTabs = sum(khatas, (k) => k.repaidTabs);
  const onTimeTabs = sum(khatas, (k) => k.onTimeTabs);
  const disputes = sum(khatas, (k) => k.disputeCount);
  const monthlySpendPaise = sum(khatas, (k) => k.monthlySpendPaise);
  const historyDays = Math.max(...khatas.map((k) => k.historyDays));
  // Only acknowledged tabs: a disputed or unacknowledged tab is the shop's claim, not proof of delinquency.
  const oldestOpenTabDays = Math.max(-1, ...khatas.map((k) => k.oldestAcknowledgedOpenTabAgeDays ?? -1));
  const onTimePct = repaidTabs ? Math.round((onTimeTabs / repaidTabs) * 100) : 0;
  const shops = `${khatas.length} shop${khatas.length === 1 ? '' : 's'}`;

  if (repaidTabs < MIN_REPAID_TABS) {
    return refer(`Only ${repaidTabs} fully repaid tabs across ${shops}; at least ${MIN_REPAID_TABS} are needed.`);
  }
  if (oldestOpenTabDays > MAX_OPEN_TAB_DAYS) {
    return decline(`A tab has been unpaid for ${oldestOpenTabDays} days (limit ${MAX_OPEN_TAB_DAYS}).`);
  }
  if (onTimePct < MIN_ON_TIME_PCT) {
    return decline(`${onTimeTabs} of ${repaidTabs} tabs were cleared within 30 days (${onTimePct}%, needs ${MIN_ON_TIME_PCT}%).`);
  }
  if (disputes > MAX_DISPUTES) {
    return refer(`${disputes} disputed entries need to be resolved with the shop first.`);
  }

  const reasons = [header, `Base limit ${rupees(MIN_LIMIT_PAISE)}.`];
  let limit = MIN_LIMIT_PAISE;
  const add = (paise: number, reason: string) => {
    limit += paise;
    reasons.push(`${paise >= 0 ? '+' : '−'}${rupees(Math.abs(paise))}: ${reason}`);
  };
  if (onTimePct >= 90) add(250_000, `${onTimePct}% of tabs cleared within 30 days.`);
  else if (onTimePct >= 75) add(100_000, `${onTimePct}% of tabs cleared within 30 days.`);
  if (repaidTabs >= 10) add(250_000, `${repaidTabs} fully repaid tabs across ${shops}.`);
  else if (repaidTabs >= 5) add(100_000, `${repaidTabs} fully repaid tabs across ${shops}.`);
  if (historyDays >= 60) add(100_000, `${historyDays} days of khata history.`);
  if (monthlySpendPaise >= 100_000) add(150_000, `${rupees(monthlySpendPaise)} of udhaar in the last 30 days.`);
  if (disputes > 0) add(-100_000 * disputes, `${disputes} disputed entr${disputes === 1 ? 'y' : 'ies'}.`);

  const limitPaise = Math.min(MAX_LIMIT_PAISE, Math.max(MIN_LIMIT_PAISE, limit));
  if (limitPaise !== limit) reasons.push(`Limit capped to the pilot range ${rupees(MIN_LIMIT_PAISE)}–${rupees(MAX_LIMIT_PAISE)}.`);
  return { decision: LenderDecision.APPROVED, limitPaise, reasons };
}

function sum<T>(items: T[], pick: (item: T) => number) {
  return items.reduce((total, item) => total + pick(item), 0);
}

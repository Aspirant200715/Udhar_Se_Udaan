export type RepaymentCandidate = {
  udhaarEntryId: string;
  amountPaise: number;
  allocatedPaise: number;
};

export type PlannedAllocation = { udhaarEntryId: string; amountPaise: number };

/** Apply an amount to the oldest debts first, using only each debt's still-unallocated capacity. */
export function planRepaymentAllocations(
  amountPaise: number,
  candidates: RepaymentCandidate[],
): PlannedAllocation[] | null {
  let remaining = amountPaise;
  const allocations: PlannedAllocation[] = [];

  for (const candidate of candidates) {
    if (remaining === 0) break;
    const available = Math.max(0, candidate.amountPaise - candidate.allocatedPaise);
    const allocated = Math.min(remaining, available);
    if (allocated > 0) {
      allocations.push({ udhaarEntryId: candidate.udhaarEntryId, amountPaise: allocated });
      remaining -= allocated;
    }
  }

  return remaining === 0 ? allocations : null;
}

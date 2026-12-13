/** 予算判定（原子的検査はRepo側。ここは純粋な判定式）。金額は円の整数で扱う。 */
export interface BudgetState {
  capYen: number;
  settledYen: number; // 確定額
  reservedYen: number; // 予約済み見積
}
export type BudgetDecision =
  | { ok: true; warn: boolean; usedAfter: number }
  | { ok: false; reason: "cap_zero" | "exceeded" | "unknown_price"; usedAfter: number };

export function decideBudget(states: BudgetState[], maxYen: number | null): BudgetDecision {
  if (maxYen === null || !Number.isFinite(maxYen) || maxYen < 0) return { ok: false, reason: "unknown_price", usedAfter: 0 };
  let warn = false,
    usedAfter = 0;
  for (const s of states) {
    const after = s.settledYen + s.reservedYen + maxYen;
    usedAfter = Math.max(usedAfter, after);
    if (s.capYen <= 0 && maxYen > 0) return { ok: false, reason: "cap_zero", usedAfter: after };
    if (after > s.capYen) return { ok: false, reason: "exceeded", usedAfter: after };
    if (after >= s.capYen * 0.8) warn = true;
  }
  return { ok: true, warn, usedAfter };
}
export const usageRatio = (s: BudgetState) => (s.capYen > 0 ? (s.settledYen + s.reservedYen) / s.capYen : 0);

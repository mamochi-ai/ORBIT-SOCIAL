import type { LedgerEntry } from "./types";
import { toFixed4, fromFixed4 } from "./decimal";

export interface MonthSummary {
  month: string;
  revenueYen: string;
  costYen: string;
  diffYen: string;
  estimatedRevenueYen: string;
  estimatedCostYen: string;
  unconverted: { currency: string; amount: string; count: number }[];
}

export function summarizeLedger(entries: LedgerEntry[]): MonthSummary[] {
  const months = new Map<string, LedgerEntry[]>();
  for (const e of entries) {
    const m = e.date.slice(0, 7);
    months.set(m, [...(months.get(m) ?? []), e]);
  }
  return [...months.entries()]
    .sort((a, b) => b[0].localeCompare(a[0]))
    .map(([month, list]) => {
      let rev = 0n,
        cost = 0n,
        eRev = 0n,
        eCost = 0n;
      const un = new Map<string, { amount: bigint; count: number }>();
      for (const e of list) {
        if (e.yen === null) {
          const u = un.get(e.currency) ?? { amount: 0n, count: 0 };
          u.amount += toFixed4(e.amount) * (e.kind === "cost" ? -1n : 1n);
          u.count++;
          un.set(e.currency, u);
          continue;
        }
        const y = toFixed4(e.yen);
        if (e.estimated) {
          if (e.kind === "revenue") eRev += y;
          else eCost += y;
        } else if (e.kind === "revenue") rev += y;
        else cost += y;
      }
      return {
        month,
        revenueYen: fromFixed4(rev),
        costYen: fromFixed4(cost),
        diffYen: fromFixed4(rev - cost),
        estimatedRevenueYen: fromFixed4(eRev),
        estimatedCostYen: fromFixed4(eCost),
        unconverted: [...un.entries()].map(([currency, u]) => ({ currency, amount: fromFixed4(u.amount, 2), count: u.count })),
      };
    });
}

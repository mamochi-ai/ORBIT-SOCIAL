import { DAY, MIN, jstDate } from "./time";

export interface SlotPost {
  id: string;
  accountId: string;
  scheduledAt: string;
}
export interface ConflictResult {
  conflicts: { postId: string; kind: "interval" | "same_time" }[];
  overDailyCap: boolean;
  messages: string[];
}

export function checkConflicts(
  candidate: SlotPost,
  others: SlotPost[],
  opts: { minIntervalMin: number; dailyCap: number },
): ConflictResult {
  const t = Date.parse(candidate.scheduledAt);
  const same = others.filter((o) => o.accountId === candidate.accountId && o.id !== candidate.id);
  const conflicts: ConflictResult["conflicts"] = [];
  for (const o of same) {
    const diff = Math.abs(Date.parse(o.scheduledAt) - t);
    if (diff === 0) conflicts.push({ postId: o.id, kind: "same_time" });
    else if (diff < opts.minIntervalMin * MIN) conflicts.push({ postId: o.id, kind: "interval" });
  }
  const day = jstDate(candidate.scheduledAt);
  const sameDay = same.filter((o) => jstDate(o.scheduledAt) === day).length + 1;
  const overDailyCap = sameDay > opts.dailyCap;
  const messages: string[] = [];
  if (conflicts.some((c) => c.kind === "same_time")) messages.push("同じ時刻に予約があります");
  if (conflicts.some((c) => c.kind === "interval")) messages.push(`投稿間隔が${opts.minIntervalMin / 60}時間未満です`);
  if (overDailyCap) messages.push(`1日の上限（${opts.dailyCap}件）を超えます`);
  return { conflicts, overDailyCap, messages };
}

export const OVERDUE_LIMIT_MS = 15 * MIN;
export const RETRY_DELAYS_MS = [1 * MIN, 5 * MIN, 15 * MIN];
export const MAX_RETRIES = 3;
export const LEASE_MS = 2 * MIN;
export const isWithinDays = (iso: string, now: Date, days: number) => now.getTime() - Date.parse(iso) <= days * DAY;

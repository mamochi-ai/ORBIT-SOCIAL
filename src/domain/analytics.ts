/** 分析の計算規則（SPEC 08）。欠測は null、表示は「—」。 */
import type { AccountDaily, Post, PostSnapshot, Revision } from "./types";
import { addDays, jstDate, jstParts } from "./time";

export type Metric = "followers" | "views" | "reactions";

export const dash = (n: number | null | undefined, fmt: (n: number) => string = (x) => x.toLocaleString("ja-JP")) =>
  n === null || n === undefined || !Number.isFinite(n) ? "—" : fmt(n);
export const pctText = (p: number | null) => (p === null ? "—" : `${p >= 0 ? "+" : ""}${(p * 100).toFixed(1)}%`);

export function changeRatio(cur: number | null, prev: number | null): number | null {
  if (cur === null || prev === null || prev === 0) return null;
  return (cur - prev) / prev;
}
export function reactionsOf(s: Pick<PostSnapshot, "likes" | "replies" | "reposts" | "quotes">): number | null {
  const v = [s.likes, s.replies, s.reposts, s.quotes];
  if (v.every((x) => x === null)) return null;
  return v.reduce<number>((a, b) => a + (b ?? 0), 0);
}
export const rate = (reactions: number | null, views: number | null) =>
  reactions === null || views === null || views === 0 ? null : reactions / views;

/** 各投稿の最新スナップショットのみ採用（累積値の二重加算を防ぐ） */
export function latestSnapshots(snaps: PostSnapshot[]): Map<string, PostSnapshot> {
  const m = new Map<string, PostSnapshot>();
  for (const s of snaps) {
    const cur = m.get(s.postId);
    if (!cur || cur.observedAt < s.observedAt) m.set(s.postId, s);
  }
  return m;
}

export interface PeriodInput {
  accountIds: string[];
  days: number;
  today: string; // JST YYYY-MM-DD
  daily: AccountDaily[];
  posts: Post[];
  snapshots: PostSnapshot[];
}
export interface PeriodTotals {
  followers: number | null;
  gain: number | null;
  views: number | null;
  reactions: number | null;
  reactionRate: number | null;
  posts: number;
  missingDays: number;
}
export interface Summary {
  current: PeriodTotals;
  previous: PeriodTotals;
  change: { views: number | null; reactions: number | null; gain: number | null; followers: number | null };
  series: { date: string; followers: number | null; views: number | null; reactions: number | null }[];
  perAccount: Record<string, PeriodTotals>;
  syncedAt: string | null;
}

function dates(end: string, days: number) {
  return Array.from({ length: days }, (_, i) => addDays(end, i - days + 1));
}

function totals(input: PeriodInput, accountIds: string[], end: string, latest: Map<string, PostSnapshot>): PeriodTotals {
  const ds = dates(end, input.days);
  const start = ds[0]!;
  const before = addDays(start, -1);
  let followers: number | null = null,
    gain: number | null = null,
    views: number | null = null,
    reactions: number | null = null,
    missingDays = 0,
    posts = 0;
  for (const acc of accountIds) {
    const rows = input.daily.filter((d) => d.accountId === acc);
    const byDate = new Map(rows.map((r) => [r.localDate, r]));
    // 期末スナップショット（期間内の最新の非欠測値）
    let endVal: number | null = null;
    for (let i = ds.length - 1; i >= 0; i--) {
      const v = byDate.get(ds[i]!)?.followers;
      if (v !== null && v !== undefined) {
        endVal = v;
        break;
      }
    }
    const baseVal = byDate.get(before)?.followers ?? null;
    if (endVal !== null) followers = (followers ?? 0) + endVal;
    if (endVal !== null && baseVal !== null) gain = (gain ?? 0) + (endVal - baseVal);
    for (const d of ds) {
      const v = byDate.get(d)?.views;
      if (v === null || v === undefined) missingDays++;
      else views = (views ?? 0) + v;
    }
    for (const p of input.posts) {
      if (p.accountId !== acc || p.state !== "published" || !p.publishedAt) continue;
      const pd = jstDate(p.publishedAt);
      if (pd < start || pd > end) continue;
      posts++;
      const s = latest.get(p.id);
      const r = s ? reactionsOf(s) : null;
      if (r !== null) reactions = (reactions ?? 0) + r;
    }
  }
  return { followers, gain, views, reactions, reactionRate: rate(reactions, views), posts, missingDays };
}

export function summarize(input: PeriodInput): Summary {
  const latest = latestSnapshots(input.snapshots);
  const current = totals(input, input.accountIds, input.today, latest);
  const previous = totals(input, input.accountIds, addDays(input.today, -input.days), latest);
  const perAccount: Record<string, PeriodTotals> = {};
  for (const a of input.accountIds) perAccount[a] = totals(input, [a], input.today, latest);
  const ds = dates(input.today, input.days);
  const series = ds.map((date) => {
    let f: number | null = null,
      v: number | null = null,
      r: number | null = null;
    for (const a of input.accountIds) {
      const row = input.daily.find((d) => d.accountId === a && d.localDate === date);
      if (row?.followers != null) f = (f ?? 0) + row.followers;
      if (row?.views != null) v = (v ?? 0) + row.views;
    }
    for (const p of input.posts) {
      if (!input.accountIds.includes(p.accountId) || p.state !== "published" || !p.publishedAt) continue;
      if (jstDate(p.publishedAt) !== date) continue;
      const s = latest.get(p.id);
      const x = s ? reactionsOf(s) : null;
      if (x !== null) r = (r ?? 0) + x;
    }
    return { date, followers: f, views: v, reactions: r };
  });
  const synced = input.daily.filter((d) => input.accountIds.includes(d.accountId)).map((d) => d.syncedAt).sort();
  return {
    current,
    previous,
    change: {
      views: changeRatio(current.views, previous.views),
      reactions: changeRatio(current.reactions, previous.reactions),
      gain: changeRatio(current.gain, previous.gain),
      followers: changeRatio(current.followers, previous.followers),
    },
    series,
    perAccount,
    syncedAt: synced.at(-1) ?? null,
  };
}

export interface PostInsight {
  postId: string;
  accountId: string;
  text: string;
  publishedAt: string;
  weekday: number;
  hour: number;
  hasImage: boolean;
  views: number | null;
  reactions: number | null;
  rate: number | null;
  observedAt: string | null;
  ageHours: number | null;
}
export function postInsights(posts: Post[], revisions: Revision[], snapshots: PostSnapshot[]): PostInsight[] {
  const latest = latestSnapshots(snapshots);
  const rev = new Map(revisions.map((r) => [r.postId + ":" + r.version, r]));
  return posts
    .filter((p) => p.state === "published" && p.publishedAt)
    .map((p) => {
      const r = rev.get(p.id + ":" + p.currentVersion);
      const s = latest.get(p.id);
      const parts = jstParts(p.publishedAt!);
      const reactions = s ? reactionsOf(s) : null;
      const views = s?.views ?? null;
      return {
        postId: p.id,
        accountId: p.accountId,
        text: r?.text ?? "",
        publishedAt: p.publishedAt!,
        weekday: parts.dow,
        hour: parts.hh,
        hasImage: !!r?.mediaId,
        views,
        reactions,
        rate: rate(reactions, views),
        observedAt: s?.observedAt ?? null,
        ageHours: s?.ageHours ?? null,
      };
    })
    .sort((a, b) => b.publishedAt.localeCompare(a.publishedAt));
}

export function median(xs: number[]): number | null {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m]! : (s[m - 1]! + s[m]!) / 2;
}

export function toCsv(rows: (string | number | null)[][]): string {
  return rows
    .map((r) =>
      r
        .map((c) => {
          const s = c === null ? "" : String(c);
          return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
        })
        .join(","),
    )
    .join("\n");
}

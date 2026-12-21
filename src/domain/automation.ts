import type { Account, Level, Workspace } from "./types";
import { addDays, fromJst, jstDate, jstParts } from "./time";

export const LEVELS: Record<Level, { ai: string; human: string }> = {
  1: { ai: "企画だけ", human: "執筆・承認・予約" },
  2: { ai: "文章・画像の案", human: "修正・個別承認後に予約" },
  3: { ai: "設定済みの方針内で生成・予約・公開", human: "分析・方針変更" },
  4: { ai: "3に加え、閲覧数を見てテーマ配分を週1回まで自動調整", human: "運用範囲の決定と監督" },
};

export type Capability = "pitch" | "draft" | "auto_approve" | "auto_schedule" | "auto_adjust";

export function can(account: Pick<Account, "level" | "lv3Grant">, cap: Capability): boolean {
  const lv = account.level;
  switch (cap) {
    case "pitch":
      return lv >= 1;
    case "draft":
      return lv >= 2;
    case "auto_approve":
    case "auto_schedule":
      return lv >= 3 && !!account.lv3Grant;
    case "auto_adjust":
      return lv >= 4 && !!account.lv3Grant;
  }
}

/** "7:30" → "07:30" */
const hhmm = (s: string) => {
  const m = /^(\d{1,2}):(\d{2})$/.exec(s.trim());
  return m ? `${m[1]!.padStart(2, "0")}:${m[2]}` : null;
};

/**
 * Lv.3 自動運用で次に埋める候補の枠（JST の時間枠）。
 * いまから leadMin 分より後、horizonMin 分以内で、許可曜日・許可時間に入るものを早い順に返す。
 * 早めに作って予約しておくことで、公開前に人が投稿予定で確認・取り消しできる。
 */
export function autoSlotCandidates(input: {
  now: Date;
  slots: string[];
  weekdays: number[];
  hours: { from: string; to: string };
  leadMin?: number;
  horizonMin?: number;
}): string[] {
  const lead = (input.leadMin ?? 15) * 60_000;
  const horizon = (input.horizonMin ?? 180) * 60_000;
  const from = hhmm(input.hours.from) ?? "00:00";
  const to = hhmm(input.hours.to) ?? "23:59";
  const now = input.now.getTime();
  const out: string[] = [];
  const today = jstDate(input.now);
  for (const date of [today, addDays(today, 1)]) {
    for (const raw of input.slots) {
      const t = hhmm(raw);
      if (!t || t < from || t > to) continue;
      const iso = fromJst(date, t);
      const ms = Date.parse(iso);
      if (ms <= now + lead || ms > now + horizon) continue;
      if (!input.weekdays.includes(jstParts(iso).dow)) continue;
      out.push(iso);
    }
  }
  return [...new Set(out)].sort();
}

/** 許可テーマのうち、比率に対して最近の投稿が少ないものを選ぶ（同点は比率の高い順） */
export function pickAutoTheme(allowed: string[], ratios: { theme: string; pct: number }[], recentThemes: (string | null)[]): string {
  if (!allowed.length) return "";
  let best = allowed[0]!;
  let bestScore = -Infinity;
  for (const t of allowed) {
    const pct = ratios.find((r) => r.theme === t)?.pct ?? 1;
    const used = recentThemes.filter((x) => x === t).length;
    const score = Math.max(pct, 1) / (used + 1);
    if (score > bestScore) {
      best = t;
      bestScore = score;
    }
  }
  return best;
}

/** Lv.3 の自動運用が動かない理由（画面表示用）。空なら動ける状態 */
export function autoBlockers(
  ws: Pick<Workspace, "globalStop" | "aiTextEnabled">,
  acc: Pick<Account, "level" | "lv3Grant" | "paused" | "autoSend" | "connectionState">,
): string[] {
  if (acc.level < 3 || !acc.lv3Grant) return ["Lv.3 にして許可範囲を決める"];
  return [
    ws.globalStop && "全体停止を解除",
    acc.paused && "このアカウントを再開",
    !acc.autoSend && "予約送信スイッチをON",
    !ws.aiTextEnabled && "設定で文章生成（APIモード）をON",
    acc.connectionState !== "connected" && "Threads と連携",
    acc.lv3Grant.budgetYen <= 0 && "Lv.3 の予算を1円以上に",
  ].filter((x): x is string => !!x);
}

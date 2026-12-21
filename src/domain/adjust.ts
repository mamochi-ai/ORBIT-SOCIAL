/**
 * Lv.4 の自動調整：テーマ別の閲覧数を比べ、許可テーマ内で配分を少しだけ動かす。
 * 安全側の決まり：
 * - 対象は「キャラ設定の配分」と「Lv.3 の許可テーマ」の両方にあるテーマだけ
 * - 公開から1日以上たち、閲覧数が取れた直近28日の投稿だけを数える
 * - 各テーマ MIN_POSTS 件以上そろったテーマが2つ以上ないと動かさない
 * - 中央値で比べ、いちばん伸びたテーマが最も伸びなかったテーマの1.2倍以上のときだけ
 * - 一度に動かすのは STEP ポイント。どのテーマも FLOOR % 未満にはしない（テーマを消さない）
 */
import { median } from "./analytics";
import type { ThemeRatio } from "./types";

export const ADJUST = { MIN_POSTS: 3, STEP: 5, FLOOR: 5, LIFT: 1.2, WINDOW_DAYS: 28, SETTLE_HOURS: 24 } as const;

export interface ThemeStat {
  theme: string;
  posts: number;
  medianViews: number | null;
}

export function themeStats(
  themes: string[],
  posts: { theme: string | null; publishedAt: string; views: number | null }[],
  now: Date,
): ThemeStat[] {
  const from = now.getTime() - ADJUST.WINDOW_DAYS * 86_400_000;
  const to = now.getTime() - ADJUST.SETTLE_HOURS * 3_600_000;
  return themes.map((theme) => {
    const v = posts
      .filter((p) => p.theme === theme && p.views !== null)
      .filter((p) => {
        const t = Date.parse(p.publishedAt);
        return t >= from && t <= to;
      })
      .map((p) => p.views!);
    return { theme, posts: v.length, medianViews: median(v) };
  });
}

export type AdjustProposal =
  | { ok: true; from: string; to: string; after: ThemeRatio[]; reason: string; stats: ThemeStat[] }
  | { ok: false; reason: string; stats: ThemeStat[] };

export function proposeThemeAdjust(ratios: ThemeRatio[], allowedThemes: string[], stats: ThemeStat[]): AdjustProposal {
  const targets = ratios.filter((r) => allowedThemes.includes(r.theme)).map((r) => r.theme);
  if (targets.length < 2) return { ok: false, reason: "調整できるテーマが2つ未満です（キャラ設定の配分と許可テーマで、同じ名前のテーマが2つ以上必要）", stats };
  const ready = stats.filter((s) => targets.includes(s.theme) && s.posts >= ADJUST.MIN_POSTS && s.medianViews !== null);
  if (ready.length < 2) return { ok: false, reason: `データ待ち：閲覧数が取れた投稿が${ADJUST.MIN_POSTS}件以上あるテーマが2つ以上必要です`, stats };
  const sorted = [...ready].sort((a, b) => b.medianViews! - a.medianViews!);
  const best = sorted[0]!;
  // 最も伸びなかったテーマのうち、配分を削れるもの
  const worst = [...sorted].reverse().find((s) => (ratios.find((r) => r.theme === s.theme)?.pct ?? 0) - ADJUST.STEP >= ADJUST.FLOOR && s.theme !== best.theme);
  if (!worst) return { ok: false, reason: "これ以上減らせるテーマがありません（各テーマ最低5%）", stats };
  if (best.medianViews! < Math.max(worst.medianViews!, 1) * ADJUST.LIFT)
    return { ok: false, reason: "テーマ間の差が小さいため、配分は変えません", stats };
  const after = ratios.map((r) =>
    r.theme === best.theme ? { ...r, pct: r.pct + ADJUST.STEP } : r.theme === worst.theme ? { ...r, pct: r.pct - ADJUST.STEP } : { ...r },
  );
  const reason = `閲覧数の中央値：「${best.theme}」${Math.round(best.medianViews!)}（${best.posts}件）、「${worst.theme}」${Math.round(worst.medianViews!)}（${worst.posts}件）。「${worst.theme}」から「${best.theme}」へ${ADJUST.STEP}ポイント移しました`;
  return { ok: true, from: worst.theme, to: best.theme, after, reason, stats };
}

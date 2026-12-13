import type { PersonaRules, ThemeRatio } from "./types";

export function validateRatios(r: ThemeRatio[]): { ok: boolean; total: number; message?: string } {
  const total = r.reduce((s, x) => s + (Number.isFinite(x.pct) ? x.pct : NaN), 0);
  if (r.some((x) => !x.theme.trim())) return { ok: false, total, message: "テーマ名が空です" };
  if (r.some((x) => x.pct < 0 || !Number.isInteger(x.pct))) return { ok: false, total, message: "比率は0以上の整数です" };
  if (total !== 100) return { ok: false, total, message: `比率の合計が${total}％です（100％にしてください）` };
  return { ok: true, total };
}

/** Lv.4 の自動変更で触れてはいけない項目 */
export const LOCKED_FIELDS = ["persona", "monthlyCapYen", "allowedUrls", "bannedWords", "level", "tone", "audience"] as const;

/** Lv.4 自動調整：許可枠内の配分のみ、最大10ポイント、1要素。違反なら理由を返す。 */
export function validateAutoAdjust(before: ThemeRatio[], after: ThemeRatio[]): string | null {
  if (before.length !== after.length) return "テーマの追加・削除は自動変更できません";
  const v = validateRatios(after);
  if (!v.ok) return v.message ?? "比率が不正です";
  let moved = 0;
  for (const b of before) {
    const a = after.find((x) => x.theme === b.theme);
    if (!a) return "テーマ名の変更は自動変更できません";
    moved += Math.abs(a.pct - b.pct);
  }
  if (moved / 2 > 10) return "配分変更は最大10ポイントです";
  return null;
}

export function diffRules(a: PersonaRules, b: PersonaRules): string[] {
  return (Object.keys(b) as (keyof PersonaRules)[]).filter((k) => JSON.stringify(a[k]) !== JSON.stringify(b[k]));
}

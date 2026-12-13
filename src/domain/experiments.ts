/** A/B実験：同一媒体で1要素だけ変更、曜日と時間帯を均等化。各群10件かつ14日以上を観察基準。 */
import type { Assignment, Experiment } from "./types";
import { DAY } from "./time";
import { median } from "./analytics";

export const MIN_PER_ARM = 10;
export const MIN_DAYS = 14;

/** 曜日×時間帯セルごとに交互割当して偏りを抑える */
export function assignArm(
  arms: [string, string],
  existing: { arm: string; weekday: number; hourBand: number }[],
  slot: { weekday: number; hourBand: number },
): string {
  const cell = existing.filter((e) => e.weekday === slot.weekday && e.hourBand === slot.hourBand);
  const count = (arm: string, list: typeof existing) => list.filter((e) => e.arm === arm).length;
  const a = count(arms[0], cell),
    b = count(arms[1], cell);
  if (a !== b) return a < b ? arms[0] : arms[1];
  const ta = count(arms[0], existing),
    tb = count(arms[1], existing);
  return ta <= tb ? arms[0] : arms[1];
}
export const hourBand = (h: number) => (h < 11 ? 0 : h < 17 ? 1 : 2);

export interface ArmStats {
  arm: string;
  n: number;
  median: number | null;
  values: number[];
}
export interface ExperimentEval {
  arms: ArmStats[];
  status: "held" | "ready";
  reasons: string[];
  note: string;
}
export function evaluate(exp: Experiment, assignments: Assignment[], values: Map<string, number | null>, now: Date): ExperimentEval {
  const arms = exp.config.arms.map((arm) => {
    const vs = assignments
      .filter((a) => a.experimentId === exp.id && a.arm === arm)
      .map((a) => values.get(a.postId))
      .filter((v): v is number => typeof v === "number");
    return { arm, n: vs.length, median: median(vs), values: vs.sort((x, y) => x - y) };
  });
  const reasons: string[] = [];
  for (const a of arms) if (a.n < Math.max(exp.minN, MIN_PER_ARM)) reasons.push(`「${a.arm}」が${a.n}件（${Math.max(exp.minN, MIN_PER_ARM)}件必要）`);
  const days = (now.getTime() - Date.parse(exp.startAt)) / DAY;
  if (days < MIN_DAYS) reasons.push(`経過${Math.floor(days)}日（${MIN_DAYS}日以上必要）`);
  return {
    arms,
    status: reasons.length ? "held" : "ready",
    reasons,
    note: "観察結果です。少数の差を因果や勝敗と断定しません。",
  };
}

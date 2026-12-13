import type { Account, Level } from "./types";

export const LEVELS: Record<Level, { ai: string; human: string }> = {
  1: { ai: "企画だけ", human: "執筆・承認・予約" },
  2: { ai: "文章・画像の案", human: "修正・個別承認後に予約" },
  3: { ai: "設定済みの方針内で生成・予約・公開", human: "分析・方針変更" },
  4: { ai: "3に加え分析と次回枠の調整", human: "運用範囲の決定と監督" },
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

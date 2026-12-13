import { describe, expect, it } from "vitest";
import { demoEnv } from "./helpers";
import { pctText } from "@/domain/analytics";

describe("デモデータ（受入01）", () => {
  it("5媒体・合計24,760人、参照画面と同じ7日間の数値", async () => {
    const { svc } = demoEnv();
    const d = await svc.dashboard(null, 7);
    expect(d.accounts).toHaveLength(5);
    expect(d.summary.current.followers).toBe(24760);
    expect(d.summary.current.gain).toBe(1110);
    expect(d.summary.current.views).toBe(190450);
    expect(d.summary.current.reactions).toBe(10856);
    expect(pctText(d.summary.change.views)).toBe("+18.6%");
    expect(pctText(d.summary.change.reactions)).toBe("+12.2%");
    const per = d.accounts.map((a) => [a.name, d.summary.perAccount[a.id]!.followers, d.summary.perAccount[a.id]!.gain, d.summary.perAccount[a.id]!.views]);
    expect(per).toEqual([
      ["限界マーモット", 8420, 426, 68420], ["AIで作ってみた", 6150, 318, 52160], ["間取り研究所", 4320, 186, 32400],
      ["知らない日本", 3680, 123, 24650], ["1分雑学研究所", 2190, 57, 12820],
    ]);
    expect(d.upcoming.slice(0, 4).map((p) => p.scheduledAt)).toEqual([
      "2026-12-13T22:30:00.000Z", "2026-12-14T03:15:00.000Z", "2026-12-14T09:30:00.000Z", "2026-12-14T12:00:00.000Z",
    ]);
  });
  it("30日表示も計算できる", async () => {
    const { svc } = demoEnv();
    const d = await svc.dashboard(null, 30);
    expect(d.summary.series).toHaveLength(30);
    expect(d.summary.current.views).toBeGreaterThan(190450);
  });
});

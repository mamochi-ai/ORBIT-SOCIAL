import { describe, it, expect } from "vitest";
import { OrbitService } from "@/core/service";
import type { TextGenerator } from "@/core/providers";
import { DEMO_OWNER } from "@/demo/seed";
import { autoSlotCandidates, pickAutoTheme } from "@/domain/automation";
import { fromJst } from "@/domain/time";
import { demoEnv } from "./helpers";

/** 生成のたびに違う本文を返す有料（単価 yen）の模擬AI。bad=true なら禁止語を含む案だけを返す */
function gen(yen: number, opts: { bad?: boolean; fail?: boolean; aiFlag?: boolean } = {}) {
  let n = 0;
  const g: TextGenerator & { calls: () => number } = {
    label: "テスト",
    maxEstimateYen: () => yen,
    calls: () => n,
    generate: async () => {
      n++;
      if (opts.fail) throw new Error("AI API エラー（HTTP 500）");
      const text = (i: number) => (opts.bad ? `上司の実名を出す話 ${n}-${i}` : `自動運用のテスト本文です。番号 ${n}-${i} の独り言。`);
      return { raw: JSON.stringify({ candidates: [1, 2, 3].map((i) => ({ text: text(i), angle: "t", sourceIds: [], imageBrief: "", alt: "", flags: opts.aiFlag ? ["資料未提示のため、豆知識は掲載していません"] : [] })) }), costYen: yen };
    },
  };
  return g;
}

/** 2027-01-12（火）06:00 JST。07:30 の枠が90分後に来る */
const AT = fromJst("2027-01-12", "06:00");

async function setup(o: { yen?: number; bad?: boolean; fail?: boolean; aiFlag?: boolean; allowAiFlags?: boolean; level?: 2 | 3; budget?: number; stop?: boolean } = {}) {
  const env = demoEnv(AT);
  const g = gen(o.yen ?? 3, o);
  const ws = (await env.svc.workspace())!;
  await env.svc.updateSettings({ monthlyCapYen: 1000, aiTextEnabled: true }, ws.version);
  const svc = new OrbitService({ repo: env.repo, adapters: { ...env.adapters, text: g }, clock: env.clock, ownerId: DEMO_OWNER, actor: "scheduler", mode: "demo" });
  let acc = (await svc.accounts()).find((a) => a.slug === "marmot")!;
  // 古いデモ予約を片付けて、この日の枠を空ける
  for (const p of await env.repo.list("posts", DEMO_OWNER, { accountId: acc.id })) if (p.state === "scheduled") await env.repo.update("posts", DEMO_OWNER, p.id, { state: "cancelled" });
  const level = o.level ?? 3;
  await svc.updateAccount(acc.id, {
    level, autoSend: true, paused: false,
    lv3Grant: level >= 3 ? { themes: ["通勤", "会議"], dailyCap: 1, budgetYen: o.budget ?? 500, hours: { from: "07:00", to: "22:00" }, grantedAt: AT, allowAiFlags: o.allowAiFlags } : null,
  }, acc.version);
  acc = await svc.account(acc.id);
  if (o.stop) await svc.stop("all", "テスト");
  else {
    const w = (await svc.workspace())!;
    if (w.globalStop) await svc.resume("all");
  }
  const cost = async () => (await env.repo.list("ledger", DEMO_OWNER)).filter((l) => l.medium === "AI API").length;
  const autoPosts = async () => (await env.repo.list("posts", DEMO_OWNER, { accountId: acc.id })).filter((p) => p.createdAt >= AT);
  return { env, svc, acc, g, cost, autoPosts };
}

describe("Lv.3 自動運用：枠とテーマの選び方", () => {
  it("15分より先・3時間以内で、許可時間と曜日に入る枠だけ", () => {
    const now = new Date(fromJst("2027-01-12", "06:00"));
    const base = { now, slots: ["07:30", "18:30"], weekdays: [0, 1, 2, 3, 4, 5, 6] };
    expect(autoSlotCandidates({ ...base, hours: { from: "07:00", to: "22:00" } })).toEqual([fromJst("2027-01-12", "07:30")]);
    expect(autoSlotCandidates({ ...base, hours: { from: "08:00", to: "22:00" } })).toEqual([]);
    expect(autoSlotCandidates({ ...base, weekdays: [0], hours: { from: "07:00", to: "22:00" } })).toEqual([]);
    expect(autoSlotCandidates({ ...base, now: new Date(fromJst("2027-01-12", "07:20")), hours: { from: "07:00", to: "22:00" } })).toEqual([]);
  });
  it("比率に対して最近少ないテーマを選ぶ", () => {
    const r = [{ theme: "A", pct: 50 }, { theme: "B", pct: 50 }];
    expect(pickAutoTheme(["A", "B"], r, ["A", "A"])).toBe("B");
    expect(pickAutoTheme(["A"], r, ["A", "A"])).toBe("A");
  });
});

describe("Lv.3 自動運用：定期実行", () => {
  it("次の枠に向けて1件だけ作り、自動承認して予約する。次の定期実行では作り直さない", async () => {
    const { svc, g, cost, autoPosts } = await setup();
    const r = await svc.tick();
    expect(r.auto).toMatchObject({ generated: 1, scheduled: 1, review: 0 });
    const ps = await autoPosts();
    expect(ps.length).toBe(1);
    expect(ps[0]!.state).toBe("scheduled");
    expect(ps[0]!.scheduledAt).toBe(fromJst("2027-01-12", "07:30"));
    expect(["通勤", "会議"]).toContain(ps[0]!.theme);
    const rev = (await svc.revisions(ps[0]!.id)).at(-1)!;
    expect(rev.approvalMethod).toBe("auto");
    expect(await cost()).toBe(1);
    await svc.tick();
    expect(g.calls()).toBe(1);
    expect((await autoPosts()).length).toBe(1);
  });
  it("予約した枠の時刻になると公開される", async () => {
    const { env, svc, autoPosts } = await setup();
    await svc.tick();
    env.clock.set(fromJst("2027-01-12", "07:30"));
    const r = await svc.tick();
    expect(r.published).toBe(1);
    expect((await autoPosts())[0]!.state).toBe("published");
  });
  it("全体停止中・Lv.2 では生成も課金もしない", async () => {
    for (const o of [{ stop: true }, { level: 2 as const }]) {
      const { svc, g, cost, autoPosts } = await setup(o);
      await svc.tick();
      expect(g.calls()).toBe(0);
      expect(await cost()).toBe(0);
      expect((await autoPosts()).length).toBe(0);
    }
  });
  it("要確認（禁止語など）の案は自動承認せず、人の確認待ちにする", async () => {
    const { svc, autoPosts } = await setup({ bad: true });
    const r = await svc.tick();
    expect(r.auto).toMatchObject({ generated: 1, scheduled: 0, review: 1 });
    const ps = await autoPosts();
    expect(ps.length).toBe(1);
    expect(ps[0]!.state).toBe("review");
    expect(ps[0]!.scheduledAt).toBeNull();
  });
  it("AI の注記だけの案は、既定では確認待ち。許可設定で緩めると自動予約する", async () => {
    const strict = await setup({ aiFlag: true });
    expect((await strict.svc.tick()).auto).toMatchObject({ scheduled: 0, review: 1 });
    const relaxed = await setup({ aiFlag: true, allowAiFlags: true });
    expect((await relaxed.svc.tick()).auto).toMatchObject({ scheduled: 1, review: 0 });
  });
  it("緩めても、禁止語など ORBIT の検査に引っかかる案は自動承認しない", async () => {
    const { svc } = await setup({ bad: true, aiFlag: true, allowAiFlags: true });
    expect((await svc.tick()).auto).toMatchObject({ scheduled: 0, review: 1 });
  });
  it("生成に失敗しても同じ枠では作り直さない（費用を重ねない）", async () => {
    const { svc, g, autoPosts } = await setup({ fail: true });
    await svc.tick();
    await svc.tick();
    expect(g.calls()).toBe(1);
    expect((await autoPosts()).length).toBe(0);
  });
  it("Lv.3 の許可予算を超える単価なら生成しない", async () => {
    const { svc, g, cost } = await setup({ yen: 30, budget: 20 });
    const r = await svc.tick();
    expect(g.calls()).toBe(0);
    expect(await cost()).toBe(0);
    expect((r.auto as { notes: string[] }).notes.join()).toContain("予算");
  });
});

describe("生成の指示：AI の注記と補足を分ける", () => {
  it("flags は確認が必要な主張だけ、補足は notes に書くよう指示し、notes が無い応答も受け付ける", async () => {
    const { buildPrompt, parseCandidates } = await import("@/domain/generation");
    const p = buildPrompt({ accountName: "m", rules: { schemaVersion: 1, audience: "", tone: "", endings: "", bannedWords: [], avoid: "", imageStyle: "", assetIds: [], cta: "", pillars: [], themeRatios: [], allowedUrls: [], imagePolicy: "never", needsSource: false }, theme: "t", sources: [], memo: "", recentTexts: [] });
    expect(p.system).toContain("notes");
    const raw = JSON.stringify({ candidates: [1, 2, 3].map((i) => ({ text: `本文${i}`, angle: "a", sourceIds: [], imageBrief: "", alt: "", flags: [] })) });
    const r = parseCandidates(raw, []);
    expect(r.ok).toBe(true);
  });
});

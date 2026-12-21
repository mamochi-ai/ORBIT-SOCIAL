import { describe, it, expect } from "vitest";
import { OrbitService } from "@/core/service";
import { DEMO_OWNER } from "@/demo/seed";
import { ADJUST, proposeThemeAdjust, themeStats } from "@/domain/adjust";
import { validateAutoAdjust } from "@/domain/persona";
import { fromJst } from "@/domain/time";
import type { NewRow, Post, PostSnapshot } from "@/domain/types";
import { demoEnv } from "./helpers";

const AT = fromJst("2027-01-12", "06:00");
const NOW = new Date(AT);
const daysAgo = (d: number) => new Date(NOW.getTime() - d * 86_400_000).toISOString();
const ratios = [{ theme: "通勤", pct: 40 }, { theme: "会議", pct: 35 }, { theme: "休日", pct: 25 }];
const allowed = ["通勤", "会議", "休日"];
const rows = (theme: string, views: number, n = 3, age = 3) => Array.from({ length: n }, (_, i) => ({ theme, publishedAt: daysAgo(age + i), views: views + i }));

describe("Lv.4 配分調整の判定", () => {
  it("閲覧数の中央値が1.2倍以上違えば、最も伸びなかったテーマから伸びたテーマへ5ポイント移す", () => {
    const stats = themeStats(allowed, [...rows("通勤", 300), ...rows("会議", 1000), ...rows("休日", 500)], NOW);
    const p = proposeThemeAdjust(ratios, allowed, stats);
    expect(p.ok).toBe(true);
    if (!p.ok) return;
    expect(p.to).toBe("会議");
    expect(p.from).toBe("通勤");
    expect(p.after).toEqual([{ theme: "通勤", pct: 35 }, { theme: "会議", pct: 40 }, { theme: "休日", pct: 25 }]);
    expect(validateAutoAdjust(ratios, p.after)).toBeNull();
  });
  it("差が小さい・件数不足・公開1日未満・28日より前は動かさない", () => {
    expect(proposeThemeAdjust(ratios, allowed, themeStats(allowed, [...rows("通勤", 1000), ...rows("会議", 1100)], NOW)).ok).toBe(false);
    expect(proposeThemeAdjust(ratios, allowed, themeStats(allowed, [...rows("通勤", 100, 2), ...rows("会議", 1000)], NOW)).ok).toBe(false);
    const fresh = themeStats(allowed, [...rows("通勤", 100), ...rows("会議", 1000, 3, 0.5)], NOW);
    expect(fresh.find((s) => s.theme === "会議")!.posts).toBe(2); // 0.5日前の1件は数えない
    const old = themeStats(allowed, [...rows("通勤", 100), ...rows("会議", 1000, 3, ADJUST.WINDOW_DAYS + 1)], NOW);
    expect(old.find((s) => s.theme === "会議")!.posts).toBe(0);
  });
  it("許可テーマ外は動かさず、どのテーマも5%未満にしない", () => {
    const stats = themeStats(allowed, [...rows("通勤", 100), ...rows("会議", 1000)], NOW);
    expect(proposeThemeAdjust(ratios, ["通勤"], stats).ok).toBe(false);
    const thin = [{ theme: "通勤", pct: 5 }, { theme: "会議", pct: 95 }];
    const p = proposeThemeAdjust(thin, allowed, stats);
    expect(p.ok).toBe(false);
  });
  it("名前が一致しないときは理由を返す", () => {
    const p = proposeThemeAdjust(ratios, ["通勤ネタ", "会議ネタ"], []);
    expect(p.ok).toBe(false);
    if (!p.ok) expect(p.reason).toContain("同じ名前");
  });
});

async function setup(level: 3 | 4 = 4) {
  const env = demoEnv(AT);
  const svc = new OrbitService({ repo: env.repo, adapters: env.adapters, clock: env.clock, ownerId: DEMO_OWNER, actor: "scheduler", mode: "demo" });
  const w = (await svc.workspace())!;
  if (w.globalStop) await svc.resume("all");
  let acc = (await svc.accounts()).find((a) => a.slug === "marmot")!;
  await svc.updateAccount(acc.id, { level, lv3Grant: { themes: allowed, dailyCap: 1, budgetYen: 100, hours: { from: "07:00", to: "22:00" }, grantedAt: AT } }, acc.version);
  acc = await svc.account(acc.id);
  const add = async (theme: string, views: number, age: number) => {
    const at = daysAgo(age);
    const post = await env.repo.insert("posts", DEMO_OWNER, {
      accountId: acc.id, state: "published", currentVersion: 1, scheduledAt: at, publishedAt: at, remotePostId: null, reason: null, flags: [], theme, experimentArm: null, version: 1,
    } as unknown as NewRow<Post>);
    await env.repo.insert("post_snapshots", DEMO_OWNER, { accountId: acc.id, postId: post.id, observedAt: daysAgo(age - 1), ageHours: 24, views, likes: 1, replies: 0, reposts: 0, quotes: 0 } as NewRow<PostSnapshot>);
  };
  for (const [theme, v] of [["通勤", 300], ["会議", 1000], ["休日", 500]] as const) for (let i = 0; i < 3; i++) await add(theme, v + i, 2 + i);
  return { env, svc, acc };
}

describe("Lv.4 自動調整の実行", () => {
  it("Lv.4 なら配分を変えてキャラ設定の新しい版にし、週1回まで。元に戻せる", async () => {
    const { svc, acc } = await setup(4);
    const before = (await svc.persona(acc.id)).rules.themeRatios;
    expect(before.find((r) => r.theme === "会議")!.pct).toBe(35);
    expect((await svc.autoAdjust()).applied).toBe(1);
    const after = (await svc.persona(acc.id)).rules.themeRatios;
    expect(after.find((r) => r.theme === "会議")!.pct).toBe(40);
    expect(after.find((r) => r.theme === "通勤")!.pct).toBe(35);
    // 同じ週はもう動かさない
    expect((await svc.autoAdjust()).applied).toBe(0);
    const o = await svc.todayOverview();
    const row = o.accounts.find((a) => a.accountId === acc.id)!;
    expect(row.adjust?.last?.applied).toBe(true);
    expect(row.adjust?.status).toContain("次の調整は");
    await svc.revertRecommendation(row.adjust!.last!.id);
    expect((await svc.persona(acc.id)).rules.themeRatios.find((r) => r.theme === "会議")!.pct).toBe(35);
    // 取り消した週も再適用しない
    expect((await svc.autoAdjust()).applied).toBe(0);
    expect((await svc.todayOverview()).accounts.find((a) => a.accountId === acc.id)!.adjust?.last?.reverted).toBe(true);
  });
  it("Lv.3 では動かさず、全体停止中も動かさない", async () => {
    const l3 = await setup(3);
    expect((await l3.svc.autoAdjust()).applied).toBe(0);
    expect((await l3.svc.todayOverview()).accounts.find((a) => a.accountId === l3.acc.id)!.adjust).toBeNull();
    const l4 = await setup(4);
    await l4.svc.stop("all", "テスト");
    expect((await l4.svc.autoAdjust()).applied).toBe(0);
  });
  it("今日の様子に、調整の見込みとテーマ別の閲覧数が出る", async () => {
    const { svc, acc } = await setup(4);
    const row = (await svc.todayOverview()).accounts.find((a) => a.accountId === acc.id)!;
    expect(row.adjust?.status).toContain("調整する見込み");
    expect(row.adjust?.stats.find((s) => s.theme === "会議")).toMatchObject({ posts: 3, medianViews: 1001 });
  });
});

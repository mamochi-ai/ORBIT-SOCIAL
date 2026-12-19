import { describe, it, expect } from "vitest";
import { OrbitService } from "@/core/service";
import type { TextGenerator } from "@/core/providers";
import { DEMO_OWNER } from "@/demo/seed";
import { OpenAiText } from "@/server/adapters/openai";
import { priceFor, readUsage, usageCost } from "@/domain/pricing";
import { autoBlockers } from "@/domain/automation";
import { fromJst } from "@/domain/time";
import { demoEnv } from "./helpers";

const AT = fromJst("2027-01-12", "06:00");

function respond(body: unknown) {
  return (async () => new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } })) as unknown as typeof fetch;
}
const okBody = (usage?: unknown) => ({ output: [{ type: "message", content: [{ type: "output_text", text: '{"candidates":[]}' }] }], ...(usage ? { usage } : {}) });

describe("実費の計算", () => {
  it("トークン数×単価（米ドル/100万トークン）で出し、レートで円に換算する", () => {
    const p = priceFor("gpt-6.1-terra")!;
    const c = usageCost(1500, 600, p, 150);
    expect(c.usd).toBeCloseTo(0.0045, 10);
    expect(c.yen).toBeCloseTo(0.675, 10);
  });
  it("未知のモデルは単価なし。環境変数の単価で上書きできる", () => {
    expect(priceFor("unknown-model")).toBeNull();
    expect(priceFor("unknown-model", { inPerMTok: 3, outPerMTok: 9 })).toEqual({ inPerMTok: 3, outPerMTok: 9 });
    expect(priceFor("gpt-6.1-terra", { inPerMTok: 3, outPerMTok: null })).toEqual({ inPerMTok: 1, outPerMTok: 5 });
  });
  it("usage の形が違えば読まない", () => {
    expect(readUsage({})).toBeNull();
    expect(readUsage({ usage: { input_tokens: "x", output_tokens: 1 } })).toBeNull();
    expect(readUsage({ usage: { input_tokens: 10, output_tokens: 2 } })).toEqual({ inputTokens: 10, outputTokens: 2 });
  });
  it("OpenAI 応答の usage から実費を返す。usage が無ければ設定単価（推計）", async () => {
    const real = await new OpenAiText({ key: "k", model: "gpt-6.1-terra", priceYen: 3, usdJpy: 160 }, respond(okBody({ input_tokens: 2000, output_tokens: 1000 }))).generate({ system: "s", user: "u" });
    expect(real.usage).toEqual({ inputTokens: 2000, outputTokens: 1000, usd: 0.007, rate: 160 });
    expect(real.costYen).toBeCloseTo(1.12, 10);
    const est = await new OpenAiText({ key: "k", model: "gpt-6.1-terra", priceYen: 3 }, respond(okBody())).generate({ system: "s", user: "u" });
    expect(est.usage).toBeUndefined();
    expect(est.costYen).toBe(3);
    const unknown = await new OpenAiText({ key: "k", model: "new-model", priceYen: 3 }, respond(okBody({ input_tokens: 1, output_tokens: 1 }))).generate({ system: "s", user: "u" });
    expect(unknown.usage).toBeUndefined();
  });
});

/** 実費（usage付き）を返す模擬AI */
function gen(withUsage: boolean): TextGenerator {
  let n = 0;
  return {
    label: "テスト",
    maxEstimateYen: () => 3,
    generate: async () => {
      n++;
      const raw = JSON.stringify({ candidates: [1, 2, 3].map((i) => ({ text: `今日の様子のテスト本文 ${n}-${i}`, angle: "t", sourceIds: [], imageBrief: "", alt: "", flags: [] })) });
      return withUsage ? { raw, costYen: 0.675, usage: { inputTokens: 1500, outputTokens: 600, usd: 0.0045, rate: 150 } } : { raw, costYen: 3 };
    },
  };
}

async function setup(withUsage = true) {
  const env = demoEnv(AT);
  const ws = (await env.svc.workspace())!;
  await env.svc.updateSettings({ monthlyCapYen: 1000, aiTextEnabled: true }, ws.version);
  const svc = new OrbitService({ repo: env.repo, adapters: { ...env.adapters, text: gen(withUsage) }, clock: env.clock, ownerId: DEMO_OWNER, actor: "scheduler", mode: "demo" });
  const w = (await svc.workspace())!;
  if (w.globalStop) await svc.resume("all");
  let acc = (await svc.accounts()).find((a) => a.slug === "marmot")!;
  for (const p of await env.repo.list("posts", DEMO_OWNER, { accountId: acc.id })) if (p.state === "scheduled") await env.repo.update("posts", DEMO_OWNER, p.id, { state: "cancelled" });
  await svc.updateAccount(acc.id, { level: 3, autoSend: true, paused: false, lv3Grant: { themes: ["通勤"], dailyCap: 1, budgetYen: 100, hours: { from: "07:00", to: "22:00" }, grantedAt: AT } }, acc.version);
  acc = await svc.account(acc.id);
  return { env, svc, acc };
}

describe("実際の料金の記録", () => {
  it("usage があれば USD・レート付きで帳簿に記録し、予算は1円単位に切り上げて確定する", async () => {
    const { env, svc, acc } = await setup(true);
    await svc.generateDrafts({ accountId: acc.id, theme: "通勤", sourceIds: [], memo: "", requestId: "r1" });
    const l = (await env.repo.list("ledger", DEMO_OWNER)).filter((x) => x.medium === "AI API");
    expect(l).toHaveLength(1);
    expect(l[0]).toMatchObject({ currency: "USD", amount: "0.0045", rate: "150", estimated: false, accountId: acc.id });
    expect(l[0]!.memo).toContain("1500");
    const r = (await env.repo.list("reservations", DEMO_OWNER)).filter((x) => x.state === "settled");
    expect(r.at(-1)!.maxYen).toBe(1);
  });
  it("usage が無ければ設定単価の推計として記録する", async () => {
    const { env, svc, acc } = await setup(false);
    await svc.generateDrafts({ accountId: acc.id, theme: "通勤", sourceIds: [], memo: "", requestId: "r1" });
    const l = (await env.repo.list("ledger", DEMO_OWNER)).filter((x) => x.medium === "AI API");
    expect(l[0]).toMatchObject({ currency: "JPY", yen: "3", estimated: true });
  });
});

describe("今日の様子", () => {
  it("自動運用の結果・次の予約・費用（今日／今月）をアカウントごとに返す", async () => {
    const { svc, acc } = await setup(true);
    const auto = await svc.autopilot();
    expect(auto.scheduled).toBe(1);
    const o = await svc.todayOverview();
    expect(o.today).toBe("2027-01-12");
    const row = o.accounts.find((a) => a.accountId === acc.id)!;
    expect(row.running).toBe(true);
    expect(row.blockers).toEqual([]);
    expect(row.scheduledToday).toBe(1);
    expect(row.nextAt).toBe(fromJst("2027-01-12", "07:30"));
    expect(row.lastAuto).toMatchObject({ action: "schedule", slot: fromJst("2027-01-12", "07:30"), detail: "通勤" });
    expect(row.costTodayYen).toBeCloseTo(0.68, 2);
    expect(o.cost.today).toMatchObject({ count: 1, usd: 0.0045, estimatedCount: 0 });
    expect(o.cost.month.count).toBeGreaterThanOrEqual(1);
    expect(o.cost.capYen).toBe(1000);
  });
  it("止まっている理由を返す。Lv.2 以下は自動運用の対象外", async () => {
    const { svc, acc } = await setup(true);
    await svc.updateAccount(acc.id, { autoSend: false }, (await svc.account(acc.id)).version);
    const o = await svc.todayOverview();
    const row = o.accounts.find((a) => a.accountId === acc.id)!;
    expect(row.running).toBe(false);
    expect(row.blockers).toContain("予約送信スイッチをON");
    const lv2 = o.accounts.find((a) => a.level < 3);
    if (lv2) expect(lv2).toMatchObject({ lv3: false, running: false, blockers: [] });
  });
  it("見送りの理由も最後の自動運用として見える", async () => {
    const { svc, acc } = await setup(true);
    // 全体の月予算を0円にすると、生成は予算理由で見送られる
    await svc.updateSettings({ monthlyCapYen: 0 }, (await svc.workspace())!.version);
    await svc.autopilot();
    const row = (await svc.todayOverview()).accounts.find((a) => a.accountId === acc.id)!;
    expect(row.lastAuto?.action).toBe("skip");
    expect(row.lastAuto?.detail).toBeTruthy();
  });
  it("理由の判定は画面と共通", () => {
    const ws = { globalStop: true, aiTextEnabled: false };
    const acc = { level: 3 as const, lv3Grant: { themes: [], dailyCap: 1, budgetYen: 0, hours: { from: "07:00", to: "22:00" }, grantedAt: AT }, paused: true, autoSend: false, connectionState: "pending" as const };
    expect(autoBlockers(ws, acc)).toHaveLength(6);
    expect(autoBlockers({ globalStop: false, aiTextEnabled: true }, { ...acc, paused: false, autoSend: true, connectionState: "connected", lv3Grant: { ...acc.lv3Grant, budgetYen: 1 } })).toEqual([]);
  });
});

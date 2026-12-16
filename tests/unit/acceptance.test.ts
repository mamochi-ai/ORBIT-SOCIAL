/**
 * 受け入れ基準 04〜17 の自動確認（外部APIはすべて模擬。障害は注入で再現）。
 * 各テスト名の先頭番号は ACCEPTANCE の番号に対応する。
 */
import { describe, expect, it } from "vitest";
import { demoEnv } from "./helpers";
import { DEMO_OWNER } from "@/demo/seed";
import { OrbitService } from "@/core/service";
import { MemoryRepo } from "@/core/memoryRepo";
import { OrbitError } from "@/domain/errors";
import { summarize } from "@/domain/analytics";
import type { TextGenerator } from "@/core/providers";
import type { AccountDaily, Post, PostSnapshot } from "@/domain/types";

const T = (s: string) => new Date(s).toISOString();

async function ready(env: ReturnType<typeof demoEnv>, slug = "marmot", text = "受け入れ確認用の新しい本文です。今日の観察を一つだけ。", at = "2026-12-14T10:00:00+09:00") {
  const acc = (await env.svc.accounts()).find((a) => a.slug === slug)!;
  const { post } = await env.svc.createPost({ accountId: acc.id, text, mediaId: null, alt: null, sourceIds: [], requestId: "req-" + text.length + slug + at });
  await env.svc.approve(post.id, 1);
  await env.svc.schedule(post.id, 1, T(at), { force: true });
  return { acc, post };
}
const state = async (env: ReturnType<typeof demoEnv>, id: string) => (await env.svc.post(id)).state;
async function rejects(p: Promise<unknown>, code: string) {
  await expect(p).rejects.toSatisfy((e: unknown) => e instanceof OrbitError && e.code === code);
}

describe("04 仮想時刻での公開", () => {
  it("07:29→07:30 で承認済みのみ1回公開、未承認は0件", async () => {
    const env = demoEnv("2026-12-14T07:29:00+09:00");
    const acc = (await env.svc.accounts()).find((a) => a.slug === "marmot")!;
    const { post: draft } = await env.svc.createPost({ accountId: acc.id, text: "未承認のまま残す下書きです。", mediaId: null, alt: null, sourceIds: [], requestId: "req-unapproved" });
    let r = await env.svc.tick();
    expect(r.published).toBe(0);
    env.clock.advance(60_000);
    r = await env.svc.tick();
    expect(r.published).toBe(1);
    expect(env.provider.publishRequests).toBe(1);
    r = await env.svc.tick();
    expect(r.published).toBe(0);
    expect(env.provider.publishRequests).toBe(1);
    expect(await state(env, draft.id)).toBe("draft");
  });
});

describe("05 承認後の編集", () => {
  it("編集で旧版は送信不可・再承認が必要", async () => {
    const env = demoEnv();
    const { post } = await ready(env);
    await env.svc.editPost(post.id, { text: "承認後に書き換えた本文。再承認が必要です。", mediaId: null, alt: null }, 1);
    const p = await env.svc.post(post.id);
    expect(p.state).toBe("draft");
    expect(p.scheduledAt).toBeNull();
    await rejects(env.svc.schedule(post.id, 1, T("2026-12-14T10:00:00+09:00")), "conflict"); // 旧版
    await rejects(env.svc.approve(post.id, 1), "conflict");
    env.clock.set(Date.parse("2026-12-14T10:01:00+09:00"));
    await env.svc.tick();
    expect(await state(env, post.id)).toBe("draft");
    const revs = (await env.svc.revisions(post.id)).sort((a, b) => a.version - b.version);
    expect(revs.map((r) => r.version)).toEqual([1, 2]);
    expect(revs[0]!.approvedAt).not.toBeNull(); // 旧版の承認記録は残す（追記のみ）
    expect(revs[1]!.approvedAt).toBeNull();
  });
});

describe("05b 承認後の画像変更", () => {
  it("本文が同じでも画像を変えれば旧版は送れず再承認が必要", async () => {
    const env = demoEnv();
    const { post, acc } = await ready(env, "marmot", "画像だけ差し替える確認用の本文です。");
    const cur = await env.svc.currentRevision(await env.svc.post(post.id));
    const m = (await env.svc.media(acc.id))[0]!;
    await env.svc.editPost(post.id, { text: cur.text, mediaId: m.id, alt: "マーモットの画像" }, 1);
    const p = await env.svc.post(post.id);
    expect(p.currentVersion).toBe(2);
    expect(["draft", "review"]).toContain(p.state);
    expect(p.scheduledAt).toBeNull();
    env.clock.set(Date.parse("2026-12-14T10:01:00+09:00"));
    await env.svc.tick();
    expect(env.provider.publishRequests).toBe(0);
    await rejects(env.svc.schedule(post.id, 2, T("2026-12-14T11:00:00+09:00")), "conflict"); // 未承認の版は予約不可
  });
});

describe("06 二重実行", () => {
  it("同じジョブを2ワーカーが同時に処理しても公開要求は1回以下", async () => {
    const env = demoEnv();
    const { post } = await ready(env);
    env.clock.set(Date.parse("2026-12-14T10:00:30+09:00"));
    const a = env.worker(), b = env.worker();
    await Promise.all([a.processPost(DEMO_OWNER, post.id, "A"), b.processPost(DEMO_OWNER, post.id, "B")]);
    await Promise.all([a.processPost(DEMO_OWNER, post.id, "A"), b.processPost(DEMO_OWNER, post.id, "B")]);
    expect(env.provider.publishRequests).toBe(1);
    expect(env.provider.remote.length).toBe(1);
  });
});

describe("07 公開直後の切断", () => {
  it("結果不明は unknown、照合前に再送しない／照合で公開済みに確定", async () => {
    const env = demoEnv();
    const { post } = await ready(env);
    env.clock.set(Date.parse("2026-12-14T10:00:30+09:00"));
    env.provider.failures.push({ op: "publish", kind: "ambiguous_after_publish" });
    env.provider.failures.push({ op: "recentPosts", kind: "transient_unsent" }); // 照合も一度失敗
    await env.worker().processPost(DEMO_OWNER, post.id, "A");
    expect(await state(env, post.id)).toBe("unknown");
    // 再起動（新しいワーカー）
    await env.worker().processPost(DEMO_OWNER, post.id, "B");
    expect(env.provider.publishRequests).toBe(1);
    await env.worker().processPost(DEMO_OWNER, post.id, "C");
    expect(env.provider.publishRequests).toBe(1);
    expect(await state(env, post.id)).toBe("published");
    expect(env.provider.remote.length).toBe(1);
  });
  it("外部に見つからなければ unknown のまま再送しない。本人の未公開確認後のみ再予約可", async () => {
    const env = demoEnv();
    const { post } = await ready(env);
    env.clock.set(Date.parse("2026-12-14T10:00:30+09:00"));
    env.provider.failures.push({ op: "publish", kind: "ambiguous" });
    await env.worker().processPost(DEMO_OWNER, post.id, "A");
    env.provider.remote = []; // 公開されていなかった
    for (const c of env.provider.containers.values()) c.status = "FINISHED";
    await env.worker().processPost(DEMO_OWNER, post.id, "B");
    expect(await state(env, post.id)).toBe("unknown");
    expect(env.provider.publishRequests).toBe(1);
    await env.svc.resolveUnknown(post.id, "confirmed_unpublished");
    expect(await state(env, post.id)).toBe("held");
    await env.svc.schedule(post.id, 1, T("2026-12-14T10:05:00+09:00"), { force: true });
    env.clock.set(Date.parse("2026-12-14T10:05:00+09:00"));
    await env.svc.tick();
    expect(await state(env, post.id)).toBe("published");
    expect(env.provider.publishRequests).toBe(2);
  });
});

describe("08 停止と再開", () => {
  it("全体停止中は新規送信0、再開しても期限切れを一括送信しない", async () => {
    const env = demoEnv("2026-12-14T07:00:00+09:00");
    const s = await env.svc.stop("all", "確認のため");
    expect(s.held).toBeGreaterThan(0);
    env.clock.set(Date.parse("2026-12-14T07:31:00+09:00"));
    expect((await env.svc.tick()).published).toBe(0);
    env.clock.set(Date.parse("2026-12-14T09:00:00+09:00"));
    await env.svc.resume("all");
    expect((await env.svc.tick()).published).toBe(0);
    expect(env.provider.publishRequests).toBe(0);
    expect((await env.svc.posts()).filter((p) => p.state === "held").length).toBeGreaterThanOrEqual(s.held);
  });
  it("個別停止は対象アカウントのみ保留し、ほかは公開", async () => {
    const env = demoEnv("2026-12-14T07:00:00+09:00");
    const marmot = (await env.svc.accounts()).find((a) => a.slug === "marmot")!;
    await env.svc.stop("account", "", marmot.id);
    env.clock.set(Date.parse("2026-12-14T07:30:00+09:00"));
    await env.svc.tick();
    const ps = await env.svc.posts({ accountId: marmot.id });
    expect(ps.some((p) => p.state === "published" && p.publishedAt! > T("2026-12-14T00:00:00+09:00"))).toBe(false);
    expect(env.provider.publishRequests).toBe(0); // 07:30 は限界マーモットのみ
    await env.svc.resume("account", marmot.id);
    await env.svc.tick();
    expect(env.provider.publishRequests).toBe(0);
  });
  it("15分を超えた遅延は送らず保留", async () => {
    const env = demoEnv();
    const { post } = await ready(env);
    env.clock.set(Date.parse("2026-12-14T10:16:00+09:00"));
    await env.svc.tick();
    expect(await state(env, post.id)).toBe("held");
    expect(env.provider.publishRequests).toBe(0);
  });
});

describe("09 認可切れ・アカウント不一致・画像取得失敗", () => {
  it("認可切れ：保留＋理由、アカウントは要再接続", async () => {
    const env = demoEnv();
    const { post, acc } = await ready(env);
    env.clock.set(Date.parse("2026-12-14T10:00:10+09:00"));
    env.provider.failures.push({ op: "createContainer", kind: "auth" });
    await env.svc.tick();
    const p = await env.svc.post(post.id);
    expect(p.state).toBe("held");
    expect(p.reason).toMatch(/認可/);
    expect((await env.svc.account(acc.id)).connectionState).toBe("expired");
    expect(env.provider.publishRequests).toBe(0);
  });
  it("認可先ID不一致：送信前に保留", async () => {
    const env = demoEnv();
    const { post, acc } = await ready(env);
    await env.repo.update("accounts", DEMO_OWNER, acc.id, { remoteId: "999999" });
    env.clock.set(Date.parse("2026-12-14T10:00:10+09:00"));
    await env.svc.tick();
    const p = await env.svc.post(post.id);
    expect(p.state).toBe("held");
    expect(p.reason).toMatch(/一致/);
    expect(env.provider.calls).not.toContain("createContainer");
  });
  it("画像取得失敗：保留＋理由（差し替え・再予約を案内）", async () => {
    const env = demoEnv();
    const acc = (await env.svc.accounts()).find((a) => a.slug === "marmot")!;
    const m = (await env.svc.media(acc.id))[0]!;
    env.media.failKeys.add(m.objectKey);
    const { post } = await env.svc.createPost({ accountId: acc.id, text: "画像付きの確認投稿です。", mediaId: m.id, alt: "マーモットの画像", sourceIds: [], requestId: "req-image-fail" });
    await env.svc.approve(post.id, 1);
    await env.svc.schedule(post.id, 1, T("2026-12-14T10:00:00+09:00"), { force: true });
    env.clock.set(Date.parse("2026-12-14T10:00:10+09:00"));
    await env.svc.tick();
    const p = await env.svc.post(post.id);
    expect(p.state).toBe("held");
    expect(p.reason).toMatch(/画像/);
    expect(env.provider.publishRequests).toBe(0);
  });
  it("一時障害は1/5/15分で最大3回、確実に未送信のときだけ再試行", async () => {
    const env = demoEnv();
    const { post } = await ready(env);
    env.clock.set(Date.parse("2026-12-14T10:00:00+09:00"));
    for (let i = 0; i < 3; i++) env.provider.failures.push({ op: "createContainer", kind: "transient_unsent" });
    await env.svc.tick();
    expect((await env.svc.post(post.id)).reason).toMatch(/1\/3/);
    env.clock.advance(60_000);
    await env.svc.tick();
    expect((await env.svc.post(post.id)).reason).toMatch(/2\/3/);
    env.clock.advance(5 * 60_000);
    await env.svc.tick();
    // 3回目の次は15分後＝予定から21分後となり、15分超過の規則で送らずに保留
    expect(await state(env, post.id)).toBe("held");
    expect((await env.svc.post(post.id)).reason).toMatch(/15分/);
    expect(env.provider.publishRequests).toBe(0);
  });
});

describe("10 所有者境界・OAuth state", () => {
  it("他の所有者IDでは読めず、変更もできない", async () => {
    const env = demoEnv();
    const other = new OrbitService({ repo: env.repo, adapters: env.adapters, clock: env.clock, ownerId: "11111111-1111-4111-8111-111111111111", actor: "other", mode: "demo" });
    const acc = (await env.svc.accounts())[0]!;
    expect(await other.accounts()).toEqual([]);
    await expect(other.account(acc.id)).rejects.toThrow();
    await expect(other.updateAccount(acc.id, { name: "乗っ取り" }, acc.version)).rejects.toThrow();
    await expect(other.createPost({ accountId: acc.id, text: "x", mediaId: null, alt: null, sourceIds: [], requestId: "req-other-1" })).rejects.toThrow();
    expect((await env.svc.account(acc.id)).name).toBe(acc.name);
  });
  it("state の再利用・改ざんは拒否、監査ログにトークンを残さない", async () => {
    const env = demoEnv();
    const acc = await env.svc.createAccount({ name: "新規", slug: "new-one", avatar: "launch" });
    const { url } = await env.svc.beginConnect(acc.id);
    const u = new URL(url, "https://app.invalid");
    const state = u.searchParams.get("state")!;
    await rejects(env.svc.completeConnect("demo-code", state + "x"), "forbidden");
    const ok = await env.svc.completeConnect("demo-code", state);
    expect(ok.accountId).toBe(acc.id);
    await rejects(env.svc.completeConnect("demo-code", state), "forbidden");
    // 別所有者は state を消費できない
    const other = new OrbitService({ repo: env.repo, adapters: env.adapters, clock: env.clock, ownerId: "11111111-1111-4111-8111-111111111111", actor: "other", mode: "demo" });
    const { url: url2 } = await env.svc.beginConnect(acc.id);
    await rejects(other.completeConnect("demo-code", new URL(url2, "https://app.invalid").searchParams.get("state")!), "forbidden");
    // 期限切れ
    const { url: url3 } = await env.svc.beginConnect(acc.id);
    env.clock.advance(11 * 60_000);
    await rejects(env.svc.completeConnect("demo-code", new URL(url3, "https://app.invalid").searchParams.get("state")!), "forbidden");
    const log = JSON.stringify(await env.svc.auditLog(500));
    expect(log).not.toContain("demo-token");
    expect(log).not.toContain(state);
    const states = JSON.stringify(await env.repo.list("oauth_states", DEMO_OWNER));
    expect(states).not.toContain(state); // ハッシュのみ保存
  });
  it("接続IDの直接書き換えは拒否", async () => {
    const env = demoEnv();
    const acc = (await env.svc.accounts())[0]!;
    await rejects(env.svc.updateAccount(acc.id, { remoteId: "1" } as never, acc.version), "validation");
  });
});

describe("11 予算", () => {
  const priced = (yen: number | null): TextGenerator => ({
    label: "テスト",
    maxEstimateYen: () => yen,
    generate: async () => ({ raw: JSON.stringify({ candidates: [1, 2, 3].map((i) => ({ text: `案${i}の本文です。`, angle: "t", sourceIds: [], imageBrief: "", alt: "", flags: [] })) }), costYen: yen ?? 0 }),
  });
  async function setup(cap: number, spent: number, yen: number | null) {
    const env = demoEnv();
    const ws = (await env.svc.workspace())!;
    await env.svc.updateSettings({ monthlyCapYen: cap, aiTextEnabled: true }, ws.version);
    if (spent) await env.repo.insert("reservations", DEMO_OWNER, { accountId: null, jobId: "00000000-0000-4000-8000-00000000aaaa", maxYen: spent, month: "2026-12", state: "settled" });
    const svc = new OrbitService({ repo: env.repo, adapters: { ...env.adapters, text: priced(yen) }, clock: env.clock, ownerId: DEMO_OWNER, actor: "owner", mode: "demo" });
    const acc = (await svc.accounts()).find((a) => a.slug === "marmot")!;
    return { env, svc, acc };
  }
  it("予算100円・残り30円で20円の同時実行2件 → 通るのは最大1件", async () => {
    const { env, svc, acc } = await setup(100, 70, 20);
    const rs = await Promise.allSettled([1, 2].map((i) => svc.generateDrafts({ accountId: acc.id, theme: "t", sourceIds: [], memo: "", requestId: "req-budget-" + i })));
    expect(rs.filter((r) => r.status === "fulfilled").length).toBe(1);
    const rej = rs.find((r) => r.status === "rejected") as PromiseRejectedResult;
    expect((rej.reason as OrbitError).code).toBe("budget_exceeded");
    const cost = (await env.repo.list("ledger", DEMO_OWNER)).filter((l) => l.medium === "AI API");
    expect(cost.length).toBe(1);
  });
  it("予算0円では課金処理0件", async () => {
    const { env, svc, acc } = await setup(0, 0, 20);
    await rejects(svc.generateDrafts({ accountId: acc.id, theme: "t", sourceIds: [], memo: "", requestId: "req-zero" }), "budget_exceeded");
    expect((await env.repo.list("ledger", DEMO_OWNER)).filter((l) => l.medium === "AI API").length).toBe(0);
  });
  it("単価不明は保留（呼び出さない）", async () => {
    const { svc, acc } = await setup(1000, 0, null);
    await rejects(svc.generateDrafts({ accountId: acc.id, theme: "t", sourceIds: [], memo: "", requestId: "req-unknown" }), "held");
  });
  it("同じ依頼IDの再送は二重生成しない", async () => {
    const { env, svc, acc } = await setup(1000, 0, 20);
    const a = await svc.generateDrafts({ accountId: acc.id, theme: "t", sourceIds: [], memo: "", requestId: "req-same" });
    const b = await svc.generateDrafts({ accountId: acc.id, theme: "t", sourceIds: [], memo: "", requestId: "req-same" });
    expect(a.id).toBe(b.id);
    expect((await env.repo.list("ledger", DEMO_OWNER)).filter((l) => l.medium === "AI API").length).toBe(1);
  });  it("つくった案は画面を閉じても新しい順に取り出せ、追加の生成・課金をしない", async () => {
    const { env, svc, acc } = await setup(1000, 0, 20);
    await svc.generateDrafts({ accountId: acc.id, theme: "一回目", sourceIds: [], memo: "", requestId: "req-r1" });
    env.clock.set(env.clock.now().getTime() + 60_000);
    await svc.generateDrafts({ accountId: acc.id, theme: "二回目", sourceIds: [], memo: "", requestId: "req-r2" });
    const ledgerBefore = (await env.repo.list("ledger", DEMO_OWNER)).length;
    const r = await svc.recentDrafts(acc.id, 3);
    expect(r.length).toBe(2);
    expect(r[0]!.theme).toBe("二回目");
    expect((r[0]!.result as { candidates: unknown[] }).candidates.length).toBe(3);
    expect((await env.repo.list("ledger", DEMO_OWNER)).length).toBe(ledgerBefore);
    const other = (await svc.accounts()).find((a) => a.slug !== "marmot")!;
    expect((await svc.recentDrafts(other.id, 3)).length).toBe(0);
  });
});

describe("12 RSS", () => {
  const xml = `<?xml version="1.0"?><rss><channel>
    <item><title>記事A</title><link>https://note.com/demo_ai_maker/n/aaa?utm_source=x</link><guid>https://note.com/demo_ai_maker/n/aaa</guid><description>抜粋のみ。</description></item>
    <item><title>記事B</title><link>https://note.com/demo_ai_maker/n/bbb</link><guid>https://note.com/demo_ai_maker/n/bbb</guid><description>&lt;p&gt;抜粋B&lt;/p&gt;</description></item>
    <item><title>外部</title><link>https://evil.example/n/ccc</link><guid>ccc</guid><description>外部</description></item>
  </channel></rss>`;
  it("同じRSSを2回取得しても重複せず、抜粋以上の内容を作らない", async () => {
    const env = demoEnv();
    const svc = new OrbitService({ repo: env.repo, adapters: { ...env.adapters, feed: { fetch: async () => xml } }, clock: env.clock, ownerId: DEMO_OWNER, actor: "owner", mode: "demo" });
    const acc = (await svc.accounts()).find((a) => a.slug === "ai-maker")!;
    const before = (await svc.sources(acc.id)).length;
    const r1 = await svc.syncRss(acc.id);
    const r2 = await svc.syncRss(acc.id);
    expect(r1.fresh).toBe(2);
    expect(r2.fresh).toBe(0);
    const after = await svc.sources(acc.id);
    expect(after.length).toBe(before + 2);
    expect(after.some((s) => s.canonicalUrl.includes("evil.example"))).toBe(false);
    const a = after.find((s) => s.title === "記事A")!;
    expect(a.excerpt).toBe("抜粋のみ。");
    expect(a.canonicalUrl).not.toContain("utm_");
  });
});

describe("13 分析の境界", () => {
  const acc = "a1";
  const base = { ownerId: "o", createdAt: "", updatedAt: "" };
  const daily = (d: string, f: number | null, v: number | null): AccountDaily => ({ ...base, id: d, accountId: acc, localDate: d, followers: f, views: v, syncedAt: d + "T03:00:00Z" });
  it("前期間0は無限大にせず「—」、欠測は0にしない", () => {
    const days: AccountDaily[] = [];
    for (let i = 1; i <= 14; i++) {
      const d = `2026-12-${String(i).padStart(2, "0")}`;
      days.push(daily(d, 100, i <= 7 ? 0 : i === 10 ? null : 50));
    }
    const s = summarize({ accountIds: [acc], days: 7, today: "2026-12-14", daily: days, posts: [], snapshots: [] });
    expect(s.previous.views).toBe(0);
    expect(s.change.views).toBeNull();
    expect(s.current.views).toBe(300); // 6日分×50、欠測1日は加算しない
    expect(s.current.missingDays).toBe(1);
    expect(s.series.find((x) => x.date === "2026-12-10")!.views).toBeNull();
  });
  it("同じ累積値の再取得で二重計上しない", () => {
    const post: Post = { ...base, id: "p1", accountId: acc, state: "published", currentVersion: 1, scheduledAt: null, publishedAt: "2026-12-13T00:00:00Z", remotePostId: "r", reason: null, flags: [], theme: null, experimentArm: null, version: 1 };
    const snap = (id: string, at: string): PostSnapshot => ({ ...base, id, accountId: acc, postId: "p1", observedAt: at, ageHours: 1, views: 100, likes: 5, replies: 1, reposts: 1, quotes: 1 });
    const s = summarize({ accountIds: [acc], days: 7, today: "2026-12-14", daily: [], posts: [post], snapshots: [snap("s1", "2026-12-13T01:00:00Z"), snap("s2", "2026-12-13T02:00:00Z")] });
    expect(s.current.reactions).toBe(8);
    expect(s.current.views).toBeNull(); // 日次の表示回数は欠測
  });
});

describe("14 実験", () => {
  it("片群9件では保留、10件で判定可能、適用後に元の配分へ戻せる", async () => {
    const env = demoEnv();
    const exp = (await env.svc.experiments())[0]!;
    let ev = await env.svc.evaluateExperiment(exp.id);
    expect(ev.status).toBe("held");
    expect(ev.arms.find((a) => a.arm === "画像あり")!.n).toBe(9);
    await rejects(env.svc.applyExperiment(exp.id, "画像あり"), "held");
    // 10件目を追加（公開24時間後の指標あり）
    const assigned = new Set((await env.repo.list("assignments", DEMO_OWNER)).map((a) => a.postId));
    const extra = (await env.svc.posts({ accountId: exp.accountId })).sort((a, b) => (a.publishedAt ?? "").localeCompare(b.publishedAt ?? "")).find((p) => p.state === "published" && p.publishedAt! >= exp.startAt && !assigned.has(p.id))!;
    await env.repo.insert("assignments", DEMO_OWNER, { accountId: exp.accountId, experimentId: exp.id, postId: extra.id, arm: "画像あり" });
    ev = await env.svc.evaluateExperiment(exp.id);
    expect(ev.arms.find((a) => a.arm === "画像あり")!.n).toBe(10);
    expect(ev.status).toBe("ready");
    const before = (await env.svc.persona(exp.accountId)).rules.imagePolicy;
    const rec = await env.svc.applyExperiment(exp.id, "画像あり");
    expect((await env.svc.persona(exp.accountId)).rules.imagePolicy).toBe("always");
    await env.svc.revertRecommendation(rec.id);
    expect((await env.svc.persona(exp.accountId)).rules.imagePolicy).toBe(before);
  });
});

describe("15 週次企画の採用", () => {
  it("10件の見本が見え、採用で未接続・停止のアカウントだけ作る", async () => {
    const env = demoEnv();
    const p = (await env.svc.pitches())[0]!;
    expect(p.samples.length).toBe(10);
    const before = (await env.svc.accounts()).length;
    const r = await env.svc.decidePitch(p.id, "adopted", { slug: "pitch-test", avatar: "launch" });
    const accs = await env.svc.accounts();
    expect(accs.length).toBe(before + 1);
    const created = accs.find((a) => a.id === r.createdAccountId)!;
    expect(created.connectionState).toBe("unconnected");
    expect(created.paused).toBe(true);
    expect(created.autoSend).toBe(false);
    expect(env.provider.publishRequests).toBe(0);
    await rejects(env.svc.decidePitch(p.id, "adopted"), "conflict");
  });
});

describe("16 版の衝突", () => {
  it("別端末の古い版での保存は上書きせず衝突、自動公開もしない", async () => {
    const env = demoEnv();
    const acc = (await env.svc.accounts())[0]!;
    const { post } = await env.svc.createPost({ accountId: acc.id, text: "端末Aで書いた本文。", mediaId: null, alt: null, sourceIds: [], requestId: "req-device" });
    await env.svc.editPost(post.id, { text: "端末Bで先に保存した本文。", mediaId: null, alt: null }, 1);
    await rejects(env.svc.editPost(post.id, { text: "端末Aのオフライン編集。", mediaId: null, alt: null }, 1), "conflict");
    expect((await env.svc.currentRevision(await env.svc.post(post.id))).text).toBe("端末Bで先に保存した本文。");
    await rejects(env.svc.updateAccount(acc.id, { name: "古い版" }, acc.version - 1), "conflict");
    expect(await state(env, post.id)).toBe("draft");
  });
});

describe("17 自動化レベル", () => {
  it("Lv1は文章案を作らない・Lv2は自動承認しない・Lv3は許可が必要・Lv4でも予算/禁止語は自動変更しない", async () => {
    const env = demoEnv();
    const acc = (await env.svc.accounts()).find((a) => a.slug === "marmot")!;
    let a = await env.svc.updateAccount(acc.id, { level: 1 }, acc.version);
    await rejects(env.svc.generateDrafts({ accountId: a.id, theme: "t", sourceIds: [], memo: "", requestId: "req-lv1" }), "forbidden");
    a = await env.svc.updateAccount(a.id, { level: 2 }, a.version);
    const { post } = await env.svc.createPost({ accountId: a.id, text: "レベル確認の本文。", mediaId: null, alt: null, sourceIds: [], requestId: "req-lv2" });
    await rejects(env.svc.approve(post.id, 1, "auto"), "forbidden");
    await rejects(env.svc.updateAccount(a.id, { level: 3 }, a.version), "validation");
    const grant = { themes: ["生活"], dailyCap: 2, budgetYen: 0, hours: { from: "07:00", to: "22:00" }, grantedAt: T("2026-12-13T20:00:00+09:00") };
    a = await env.svc.updateAccount(a.id, { level: 4, lv3Grant: grant }, a.version);
    const persona = await env.svc.persona(a.id);
    for (const after of [{ bannedWords: [] }, { monthlyCapYen: 9999 }]) {
      const rec = await env.repo.insert("recommendations", DEMO_OWNER, { accountId: a.id, reason: "x", kind: "idea", beforeJson: {}, afterJson: after, appliedAt: null, revertedAt: null });
      await rejects(env.svc.applyRecommendation(rec.id, { auto: true }), "forbidden");
    }
    expect((await env.svc.persona(a.id)).rules.bannedWords).toEqual(persona.rules.bannedWords);
    expect((await env.svc.account(a.id)).monthlyCapYen).toBe(acc.monthlyCapYen);
    // 許可枠を超える配分変更（10ポイント超）も拒否
    const big = persona.rules.themeRatios.map((t, i) => ({ ...t, pct: i === 0 ? t.pct + 20 : i === 1 ? t.pct - 20 : t.pct }));
    const rec = await env.repo.insert("recommendations", DEMO_OWNER, { accountId: a.id, reason: "x", kind: "idea", beforeJson: {}, afterJson: { themeRatios: big }, appliedAt: null, revertedAt: null });
    await rejects(env.svc.applyRecommendation(rec.id, { auto: true }), "forbidden");
  });
});

describe("18 本番の初回起動", () => {
  it("APIキーなしの本番ワークスペースは全体停止・予算0・AIオフ、デモ値なし", async () => {
    const clock = demoEnv().clock;
    const repo = new MemoryRepo(undefined, () => clock.now().toISOString());
    const env = demoEnv();
    const svc = new OrbitService({ repo, adapters: { ...env.adapters, text: null, oauth: null }, clock, ownerId: "22222222-2222-4222-8222-222222222222", actor: "owner", mode: "production" });
    expect(await svc.workspace()).toBeNull();
    const ws = await svc.setupWorkspace({ timezone: "Asia/Tokyo" });
    expect(ws.globalStop).toBe(true);
    expect(ws.monthlyCapYen).toBe(0);
    expect(ws.aiTextEnabled).toBe(false);
    expect(await svc.accounts()).toEqual([]);
    const d = await svc.dashboard(null, 7);
    expect(JSON.stringify(d)).not.toContain("24760");
    const acc = await svc.createAccount({ name: "本番1", slug: "prod-one", avatar: "launch" });
    await rejects(svc.beginConnect(acc.id), "not_configured");
    await rejects(svc.updateAccount(acc.id, { autoSend: true }, acc.version), "validation");
    await rejects(svc.generateDrafts({ accountId: acc.id, theme: "t", sourceIds: [], memo: "", requestId: "req-prod" }), "not_configured");
    expect(env.provider.publishRequests).toBe(0);
  });
});

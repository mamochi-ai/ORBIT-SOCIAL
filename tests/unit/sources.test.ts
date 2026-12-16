import { describe, it, expect } from "vitest";
import { extractPageText, allowedHostsFrom, sniffCharset } from "@/domain/page";
import { SafePageFetcher } from "@/server/adapters/page";
import { OrbitService } from "@/core/service";
import type { TextGenerator } from "@/core/providers";
import { DEMO_OWNER } from "@/demo/seed";
import { fromJst } from "@/domain/time";
import { demoEnv } from "./helpers";

const HTML = `<!doctype html><html><head><title>方言の話 | ことば辞典</title>
<meta name="description" content="地域のことばを紹介します。">
<script>alert("x")</script><style>p{}</style></head>
<body><nav><a>ホーム</a><a>一覧</a></nav><header>サイト名</header>
<main><h1>「なまら」の意味</h1><p>北海道で&quot;とても&quot;を意味する言葉です&#12290;</p><p>会話で広く使われます。</p></main>
<footer>© 2026</footer></body></html>`;

describe("資料URL：ページから文章を取り出す", () => {
  it("タイトル・説明・本文を取り出し、スクリプトやメニューは除く", () => {
    const r = extractPageText(HTML);
    expect(r.title).toBe("方言の話 | ことば辞典");
    expect(r.text).toContain("地域のことばを紹介します。");
    expect(r.text).toContain('北海道で"とても"を意味する言葉です。');
    expect(r.text).not.toContain("alert");
    expect(r.text).not.toContain("ホーム");
    expect(r.text).not.toContain("© 2026");
  });
  it("長い本文は上限で切る", () => {
    const long = `<html><body><main><p>${"あ".repeat(5000)}</p></main></body></html>`;
    expect(extractPageText(long, 300).text.length).toBe(300);
  });
  it("許可URLからホスト名を作る（www. を外し、パス付きでもホストで判定）", () => {
    expect(allowedHostsFrom(["https://hougen-japan.com", "https://www.massan.jp/", "https://kotoba.ninjal.ac.jp/qa/yokuaru/qa-139/", "", "あいう"])).toEqual(["hougen-japan.com", "massan.jp", "kotoba.ninjal.ac.jp"]);
  });
  it("文字コードは Content-Type、なければ meta charset から", () => {
    expect(sniffCharset("text/html; charset=Shift_JIS", "")).toBe("shift_jis");
    expect(sniffCharset("text/html", '<meta charset="EUC-JP">')).toBe("euc-jp");
    expect(sniffCharset(null, "")).toBe("utf-8");
  });
});

describe("資料URL：取得（安全対策）", () => {
  const res = (body: BodyInit, init: ResponseInit = {}) => new Response(body, { headers: { "content-type": "text/html; charset=utf-8" }, ...init });
  it("許可外ホスト・許可外へのリダイレクト・http は取りに行かない", async () => {
    const calls: string[] = [];
    const f = (async (u: RequestInfo | URL) => {
      calls.push(String(u));
      return new Response(null, { status: 302, headers: { location: "https://evil.invalid/x" } });
    }) as typeof fetch;
    const p = new SafePageFetcher(f);
    await expect(p.fetch("https://evil.invalid/", ["massan.jp"])).rejects.toMatchObject({ code: "forbidden" });
    await expect(p.fetch("http://massan.jp/", ["massan.jp"])).rejects.toMatchObject({ code: "forbidden" });
    await expect(p.fetch("https://massan.jp/a", ["massan.jp"])).rejects.toMatchObject({ code: "forbidden" });
    expect(calls).toEqual(["https://massan.jp/a"]);
  });
  it("Shift_JIS のページも読める。サブドメインも許可", async () => {
    const sjis = new Uint8Array([0x3c, 0x70, 0x3e, 0x93, 0xfa, 0x96, 0x7b, 0x3c, 0x2f, 0x70, 0x3e]); // <p>日本</p>
    const f = (async () => new Response(sjis, { headers: { "content-type": "text/html; charset=Shift_JIS" } })) as typeof fetch;
    const r = await new SafePageFetcher(f).fetch("https://www.massan.jp/", ["massan.jp"]);
    expect(r.html).toContain("日本");
  });
  it("大きすぎるページ・HTML 以外は断る", async () => {
    const big = (async () => res("x".repeat(3000))) as typeof fetch;
    await expect(new SafePageFetcher(big, 1000).fetch("https://massan.jp/", ["massan.jp"])).rejects.toMatchObject({ code: "validation" });
    const pdf = (async () => new Response("%PDF", { headers: { "content-type": "application/pdf" } })) as typeof fetch;
    await expect(new SafePageFetcher(pdf).fetch("https://massan.jp/", ["massan.jp"])).rejects.toMatchObject({ code: "validation" });
  });
});

describe("資料URL：登録", () => {
  async function setup() {
    const env = demoEnv();
    const acc = (await env.svc.accounts()).find((a) => a.slug === "japan")!;
    const p = await env.svc.persona(acc.id);
    await env.svc.savePersona(acc.id, { ...p.rules, allowedUrls: ["https://hougen-japan.com"] }, "試し", (await env.svc.account(acc.id)).personaVersion);
    return { env, acc };
  }
  it("許可URLにないサイトは登録しない（取得もしない）", async () => {
    const { env, acc } = await setup();
    await expect(env.svc.addSourceUrl(acc.id, "https://massan.jp/")).rejects.toMatchObject({ code: "forbidden" });
    await expect(env.svc.addSourceUrl(acc.id, "http://hougen-japan.com/")).rejects.toMatchObject({ code: "validation" });
  });
  it("許可URLのページを取り込み、同じURLは取り直して更新する", async () => {
    const { env, acc } = await setup();
    const a = await env.svc.addSourceUrl(acc.id, "https://hougen-japan.com/page?utm_source=x");
    expect(a.title).toContain("hougen-japan.com");
    expect(a.excerpt).toContain("言い回し");
    expect(a.canonicalUrl).toBe("https://hougen-japan.com/page");
    const b = await env.svc.addSourceUrl(acc.id, "https://hougen-japan.com/page");
    expect(b.id).toBe(a.id);
    expect((await env.svc.sources(acc.id)).filter((s) => s.canonicalUrl === a.canonicalUrl).length).toBe(1);
  });
});

describe("資料URL：Lv.3 自動運用で使う", () => {
  it("まだ使っていない資料を渡し、予約したら使用済みにする", async () => {
    const at = fromJst("2027-01-12", "17:00");
    const env = demoEnv(at);
    let seen: string[] = [];
    const g: TextGenerator = {
      label: "テスト", maxEstimateYen: () => 3,
      generate: async (p) => {
        const u = JSON.parse(p.user) as { sources: { id: string }[] };
        seen = u.sources.map((s) => s.id);
        return { raw: JSON.stringify({ candidates: [1, 2, 3].map((i) => ({ text: `資料を使った自動投稿の本文 ${i}。言い回しの話です。`, angle: "t", sourceIds: seen.slice(0, 1), imageBrief: "", alt: "", flags: [] })) }), costYen: 3 };
      },
    };
    const ws = (await env.svc.workspace())!;
    await env.svc.updateSettings({ monthlyCapYen: 1000, aiTextEnabled: true }, ws.version);
    const svc = new OrbitService({ repo: env.repo, adapters: { ...env.adapters, text: g }, clock: env.clock, ownerId: DEMO_OWNER, actor: "scheduler", mode: "demo" });
    let acc = (await svc.accounts()).find((a) => a.slug === "japan")!;
    const p = await svc.persona(acc.id);
    await svc.savePersona(acc.id, { ...p.rules, needsSource: false, allowedUrls: ["https://hougen-japan.com"] }, "試し", acc.personaVersion);
    acc = await svc.account(acc.id);
    for (const x of await env.repo.list("posts", DEMO_OWNER, { accountId: acc.id })) if (x.state === "scheduled") await env.repo.update("posts", DEMO_OWNER, x.id, { state: "cancelled" });
    await svc.updateAccount(acc.id, { level: 3, autoSend: true, paused: false, slots: ["19:00"], lv3Grant: { themes: [p.rules.themeRatios[0]!.theme], dailyCap: 1, budgetYen: 500, hours: { from: "07:00", to: "22:00" }, grantedAt: at } }, acc.version);
    if ((await svc.workspace())!.globalStop) await svc.resume("all");
    const src = await svc.addSourceUrl(acc.id, "https://hougen-japan.com/a");
    const r = await svc.tick();
    expect(r.auto).toMatchObject({ scheduled: 1 });
    expect(seen).toContain(src.id);
    expect((await svc.sources(acc.id)).find((s) => s.id === src.id)!.used).toBe(true);
  });
});

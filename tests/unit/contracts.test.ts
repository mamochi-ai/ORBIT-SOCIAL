/** 外部契約テスト：Threads API・OpenAI・RSS・暗号化・署名・API経路表（fetch はすべて模擬） */
import { describe, expect, it } from "vitest";
import { ThreadsApi } from "@/server/adapters/threads";
import { OpenAiText } from "@/server/adapters/openai";
import { SafeFeedFetcher } from "@/server/adapters/feed";
import { decrypt, encrypt, parseKey } from "@/server/adapters/secrets";
import { sign, verifySignature } from "@/server/signing";
import { ProviderError } from "@/core/providers";
import { createHttpClient } from "@/client/httpClient";
import { matchRoute, ROUTES } from "@/client/routes";
import type { ApiMethod } from "@/client/api";

type Call = { url: URL; init: RequestInit };
function mockFetch(handler: (c: Call) => Response | Promise<Response>) {
  const calls: Call[] = [];
  const f = (async (input: RequestInfo | URL, init: RequestInit = {}) => {
    const c = { url: new URL(String(input)), init };
    calls.push(c);
    return handler(c);
  }) as typeof fetch;
  return { f, calls };
}
const json = (b: unknown, status = 200, headers: Record<string, string> = {}) => new Response(JSON.stringify(b), { status, headers: { "content-type": "application/json", ...headers } });
const cred = { accessToken: "TOKEN-SECRET", remoteUserId: "1784" };
const api = (f: typeof fetch) => new ThreadsApi({ appId: "app", appSecret: "APP-SECRET", graphBase: "https://graph.threads.com" }, f, 1000);

describe("Threads API アダプター", () => {
  it("認可URLは公式の形式（scope・state・redirect）", () => {
    const u = new URL(api(fetch).authorizeUrl("st", "https://example.invalid/api/threads/callback"));
    expect(u.origin + u.pathname).toBe("https://threads.com/oauth/authorize");
    expect(u.searchParams.get("scope")).toBe("threads_basic,threads_content_publish,threads_manage_insights");
    expect(u.searchParams.get("state")).toBe("st");
    expect(u.searchParams.get("response_type")).toBe("code");
  });
  it("コード交換 → 長期トークン", async () => {
    const { f, calls } = mockFetch(({ url }) =>
      url.pathname === "/oauth/access_token" ? json({ access_token: "short", user_id: 1784 }) : json({ access_token: "long", token_type: "bearer", expires_in: 5184000 }),
    );
    const r = await api(f).exchangeCode("code", "https://example.invalid/cb");
    expect(r).toMatchObject({ accessToken: "long", userId: "1784", expiresInSec: 5184000 });
    expect(calls[0]!.init.method).toBe("POST");
    expect(calls[1]!.url.pathname).toBe("/access_token");
    expect(calls[1]!.url.searchParams.get("grant_type")).toBe("th_exchange_token");
  });
  it("17桁の user_id も桁落ちせず文字列で保持する（/me の id と一致させる）", async () => {
    const raw = (body: string) => new Response(body, { status: 200, headers: { "content-type": "application/json" } });
    const { f } = mockFetch(({ url }) =>
      url.pathname === "/oauth/access_token" ? raw('{"access_token":"short","token_type":"bearer","user_id":17841405793187218}') : raw('{"access_token":"long","token_type":"bearer","expires_in":5184000}'),
    );
    const r = await api(f).exchangeCode("code", "https://example.invalid/cb");
    expect(r.userId).toBe("17841405793187218");
  });
  it("テキスト・画像コンテナ作成（alt_text, is_made_with_ai）→ 状態 → 公開", async () => {
    const { f, calls } = mockFetch(({ url }) => {
      if (url.pathname.endsWith("/threads")) return json({ id: "c1" });
      if (url.pathname.endsWith("/threads_publish")) return json({ id: "m1" });
      return json({ status: "FINISHED", id: "c1" });
    });
    const t = api(f);
    const { containerId } = await t.createContainer(cred, { text: "本文", imageUrl: "https://cdn.invalid/a.png", alt: "説明", madeWithAi: true } as never);
    const body = new URLSearchParams(String(calls[0]!.init.body));
    expect(calls[0]!.url.pathname).toBe("/v1.0/1784/threads");
    expect(body.get("media_type")).toBe("IMAGE");
    expect(body.get("alt_text")).toBe("説明");
    expect(body.get("is_made_with_ai")).toBe("true");
    expect(await t.containerStatus(cred, containerId)).toBe("FINISHED");
    expect(calls[1]!.url.searchParams.get("fields")).toBe("status,error_message");
    expect(await t.publish(cred, containerId)).toEqual({ remoteId: "m1" });
    expect(new URLSearchParams(String(calls[2]!.init.body)).get("creation_id")).toBe("c1");
  });
  it("エラー分類：401/190→auth、429→未送信の一時障害、公開中の通信断・5xx→結果不明", async () => {
    const t401 = api(mockFetch(() => json({ error: { code: 190, message: "expired" } }, 401)).f);
    await expect(t401.createContainer(cred, { text: "a", imageUrl: null, alt: null })).rejects.toMatchObject({ kind: "auth" });
    const t429 = api(mockFetch(() => json({ error: { code: 4 } }, 429, { "retry-after": "120" })).f);
    await expect(t429.createContainer(cred, { text: "a", imageUrl: null, alt: null })).rejects.toMatchObject({ kind: "transient_unsent", retryAfterMs: 120000 });
    const down = api((async () => { throw new TypeError("network"); }) as unknown as typeof fetch);
    await expect(down.publish(cred, "c1")).rejects.toMatchObject({ kind: "ambiguous" });
    await expect(down.createContainer(cred, { text: "a", imageUrl: null, alt: null })).rejects.toMatchObject({ kind: "transient_unsent" });
    const t500 = api(mockFetch(() => json({}, 502)).f);
    await expect(t500.publish(cred, "c1")).rejects.toMatchObject({ kind: "ambiguous" });
  });
  it("エラーメッセージにトークン・シークレットを含めない", async () => {
    const t = api(mockFetch(() => json({ error: { code: 100, message: "bad TOKEN-SECRET" } }, 400)).f);
    const e = await t.createContainer(cred, { text: "a", imageUrl: null, alt: null }).catch((x: unknown) => x);
    expect(e).toBeInstanceOf(ProviderError);
    expect(String((e as Error).message)).not.toContain("TOKEN-SECRET");
  });
  it("指標：欠けた指標は null（0にしない）", async () => {
    const t = api(mockFetch(() => json({ data: [{ name: "views", values: [{ value: 120 }] }, { name: "likes", values: [{ value: 0 }] }] })).f);
    expect(await t.postMetrics(cred, "m1")).toEqual({ views: 120, likes: 0, replies: null, reposts: null, quotes: null });
  });
  it("照合用の投稿履歴", async () => {
    const { f, calls } = mockFetch(() => json({ data: [{ id: "m1", text: "本文", timestamp: "2026-12-14T01:00:00+0000" }] }));
    const r = await api(f).recentPosts(cred, "2026-12-14T00:00:00Z");
    expect(r).toEqual([{ remoteId: "m1", text: "本文", createdAt: "2026-12-14T01:00:00.000Z" }]);
    expect(calls[0]!.url.searchParams.get("since")).toBe(String(Date.parse("2026-12-14T00:00:00Z") / 1000));
  });
});

describe("OpenAI アダプター", () => {
  it("Responses API の出力テキストを取り出し、単価未設定は null", async () => {
    const { f, calls } = mockFetch(() => json({ output: [{ type: "message", content: [{ type: "output_text", text: '{"candidates":[]}' }] }] }));
    const g = new OpenAiText({ key: "k", model: "m", priceYen: 3 }, f);
    expect((await g.generate({ system: "s", user: "u" })).raw).toBe('{"candidates":[]}');
    expect(calls[0]!.url.pathname).toBe("/v1/responses");
    expect(new OpenAiText({ key: "k", model: "m", priceYen: null }, f).maxEstimateYen()).toBeNull();
    // json_object 形式では入力側に JSON の語が必要
    expect(JSON.parse(String(calls[0]!.init.body)).input).toMatch(/JSON/);
  });
  it("エラー時は理由を短く添え、キーらしき文字列は伏せる", async () => {
    const { f } = mockFetch(() => json({ error: { code: "invalid_api_key", message: "Incorrect API key provided: sk-proj-abc***xyz" } }, 400));
    const err = await new OpenAiText({ key: "k", model: "m", priceYen: 3 }, f).generate({ system: "s", user: "u" }).catch((e: Error) => e);
    expect(String((err as Error).message)).toContain("HTTP 400");
    expect(String((err as Error).message)).toContain("invalid_api_key");
    expect(String((err as Error).message)).not.toContain("abc");
  });
});

describe("RSS 取得", () => {
  it("許可外ホスト・許可外へのリダイレクトは取得しない", async () => {
    const { f, calls } = mockFetch(({ url }) => (url.hostname === "note.com" ? new Response(null, { status: 302, headers: { location: "https://evil.invalid/x" } }) : new Response("<rss/>")));
    const ff = new SafeFeedFetcher(["note.com"], f);
    await expect(ff.fetch("https://evil.invalid/rss")).rejects.toThrow();
    await expect(ff.fetch("http://note.com/rss")).rejects.toThrow();
    await expect(ff.fetch("https://note.com/a/rss")).rejects.toThrow();
    expect(calls.every((c) => c.url.hostname === "note.com")).toBe(true);
  });
});

describe("認証情報の暗号化・定期実行の署名", () => {
  it("AES-GCM の往復と改ざん検出、鍵長の検査", () => {
    const key = parseKey(Buffer.alloc(32, 7).toString("base64"));
    const blob = encrypt(key, "secret-token");
    expect(blob).not.toContain("secret-token");
    expect(decrypt(key, blob)).toBe("secret-token");
    const parts = blob.split(".");
    parts[3] = Buffer.from("tampered").toString("base64");
    expect(() => decrypt(key, parts.join("."))).toThrow();
    expect(() => parseKey("c2hvcnQ=")).toThrow();
    expect(() => parseKey(null)).toThrow();
  });
  it("HMAC 署名：正しい署名のみ・時刻窓外・鍵なしは拒否", () => {
    const now = 1_800_000_000_000;
    const ts = String(now / 1000);
    const s = sign("k", ts, "{}");
    expect(verifySignature("k", ts, s, "{}", now)).toBe(true);
    expect(verifySignature("k", ts, s, '{"x":1}', now)).toBe(false);
    expect(verifySignature("k", ts, s, "{}", now + 6 * 60_000)).toBe(false);
    expect(verifySignature(null, ts, s, "{}", now)).toBe(false);
    expect(verifySignature("k", ts, "00", "{}", now)).toBe(false);
  });
});

describe("API 経路表（クライアント⇔サーバーの契約）", () => {
  it("すべての経路が一意に解決できる", () => {
    for (const [m, r] of Object.entries(ROUTES)) {
      const path = r.pattern.replace(/:[a-z]+/gi, "00000000-0000-4000-8000-000000000001");
      expect(matchRoute(r.verb, path)?.method, m).toBe(m);
    }
  });
  it("クライアントが組み立てた要求をサーバー側で同じ引数に復元できる", async () => {
    const aid = "00000000-0000-4000-8000-000000000001";
    const seen: { method: ApiMethod; args: unknown[] }[] = [];
    const f = (async (input: RequestInfo | URL, init: RequestInit = {}) => {
      const u = new URL(String(input), "https://app.invalid");
      const m = matchRoute(init.method ?? "GET", u.pathname.replace(/^\/api/, ""))!;
      const args = ROUTES[m.method].decode({ params: m.params, query: Object.fromEntries(u.searchParams), body: init.body ? JSON.parse(String(init.body)) : undefined });
      seen.push({ method: m.method, args });
      return json({ data: null });
    }) as typeof fetch;
    const c = createHttpClient("/api", f).api;
    await c.updateAccount(aid, { name: "新しい名前" }, 3);
    await c.editPost(aid, { text: "本文", mediaId: null, alt: null }, 2);
    await c.schedule(aid, 2, "2026-12-14T07:30:00+09:00", { force: true });
    await c.stop("all", "確認");
    expect(seen[0]).toEqual({ method: "updateAccount", args: [aid, { name: "新しい名前" }, 3] });
    expect(seen[1]!.method).toBe("editPost");
    expect(seen[1]!.args[2]).toBe(2);
    expect(seen[2]!.args.slice(0, 3)).toEqual([aid, 2, "2026-12-14T07:30:00+09:00"]);
    expect(seen[3]!.args.slice(0, 2)).toEqual(["all", "確認"]);
  });
  it("owner_id・接続IDなど未定義の項目は受け付けない", () => {
    const aid = "00000000-0000-4000-8000-000000000001";
    expect(() => ROUTES.updateAccount.decode({ params: { id: aid }, query: {}, body: { patch: { remoteId: "1" }, expectedVersion: 1 } })).toThrow();
    expect(() => ROUTES.createAccount.decode({ params: {}, query: {}, body: { name: "a", slug: "ab", avatar: "x", ownerId: aid } })).toThrow();
  });
  it("通信できないときはオフラインエラー（デモ値を混ぜない）", async () => {
    const c = createHttpClient("/api", (async () => { throw new TypeError("offline"); }) as unknown as typeof fetch).api;
    await expect(c.accounts()).rejects.toMatchObject({ e: { code: "offline" } });
  });
});

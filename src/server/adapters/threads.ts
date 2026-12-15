/**
 * Threads API アダプター（公式資料 2026-12 時点で確認した範囲）
 * - 認可: https://threads.com/oauth/authorize → POST {graph}/oauth/access_token → GET {graph}/access_token?grant_type=th_exchange_token
 * - 更新: GET {graph}/refresh_access_token?grant_type=th_refresh_token（60日）
 * - 投稿: POST /{user-id}/threads（media_type, text, image_url, alt_text, is_made_with_ai）→ GET /{container}?fields=status → POST /{user-id}/threads_publish
 * - 照合: GET /{user-id}/threads?fields=id,text,timestamp&since=
 * - 指標: GET /{media-id}/insights?metric=views,likes,replies,reposts,quotes ／ GET /{user-id}/threads_insights?metric=followers_count,views
 * 注意: ユーザー指標の views は公式説明で「プロフィールの表示回数」。README の未確認項目を参照。
 * トークンはログ・エラーメッセージに含めない。
 */
import { ProviderError, type OAuthProvider, type PostMetrics, type ProviderCredential, type PublishInput, type PublishProvider, type RemotePost } from "@/core/providers";

const VERSION = "v1.0";
export const THREADS_SCOPES = ["threads_basic", "threads_content_publish", "threads_manage_insights"];
type Fetch = typeof fetch;

interface GraphError {
  error?: { message?: string; code?: number; type?: string; error_subcode?: number };
}

export class ThreadsApi implements PublishProvider, OAuthProvider {
  readonly id = "threads" as const;
  constructor(
    private cfg: { appId: string; appSecret: string; graphBase: string; authBase?: string },
    private f: Fetch = (...a) => fetch(...a),
    private timeoutMs = 15_000,
  ) {}

  private async call<T>(method: "GET" | "POST", path: string, params: Record<string, string>, phase: "before_send" | "publish" | "read"): Promise<T> {
    const url = new URL(`${this.cfg.graphBase}/${path}`);
    const body = new URLSearchParams(params);
    if (method === "GET") url.search = body.toString();
    let res: Response;
    try {
      res = await this.f(url, {
        method,
        body: method === "POST" ? body : undefined,
        headers: method === "POST" ? { "content-type": "application/x-www-form-urlencoded" } : undefined,
        signal: AbortSignal.timeout(this.timeoutMs),
        redirect: "error",
      });
    } catch {
      // 応答なし：公開要求なら結果不明、それ以外は未送信扱い
      throw new ProviderError(phase === "publish" ? "ambiguous" : "transient_unsent", "Threads に接続できませんでした");
    }
    // user_id などの大きな整数は JS の数値では桁落ちするため、解析前に文字列へ置き換える
    const raw = await res.text().catch(() => "");
    let json: T & GraphError;
    try {
      json = JSON.parse(raw.replace(/"(user_id|id)"\s*:\s*(\d{15,})/g, '"$1":"$2"')) as T & GraphError;
    } catch {
      json = {} as T & GraphError;
    }
    if (res.ok && !json.error) return json;
    const code = json.error?.code;
    const retryAfter = Number(res.headers.get("retry-after"));
    const retryAfterMs = Number.isFinite(retryAfter) && retryAfter > 0 ? retryAfter * 1000 : null;
    const msg = `Threads API エラー（HTTP ${res.status}${code ? `／code ${code}` : ""}）`;
    if (res.status === 401 || code === 190) throw new ProviderError("auth", msg);
    if (res.status === 429 || code === 4 || code === 17 || code === 32 || code === 613) throw new ProviderError("transient_unsent", msg, retryAfterMs);
    if (res.status >= 500) throw new ProviderError(phase === "publish" ? "ambiguous" : "transient_unsent", msg, retryAfterMs);
    throw new ProviderError("permanent", msg);
  }

  // ---- OAuth ----
  authorizeUrl(state: string, redirectUri: string) {
    const u = new URL(`${this.cfg.authBase ?? "https://threads.com"}/oauth/authorize`);
    u.search = new URLSearchParams({ client_id: this.cfg.appId, redirect_uri: redirectUri, scope: THREADS_SCOPES.join(","), response_type: "code", state }).toString();
    return u.toString();
  }
  async exchangeCode(code: string, redirectUri: string) {
    const short = await this.call<{ access_token: string; user_id: string | number }>("POST", "oauth/access_token", {
      client_id: this.cfg.appId, client_secret: this.cfg.appSecret, grant_type: "authorization_code", redirect_uri: redirectUri, code,
    }, "read");
    const long = await this.call<{ access_token: string; expires_in: number }>("GET", "access_token", { grant_type: "th_exchange_token", client_secret: this.cfg.appSecret, access_token: short.access_token }, "read");
    return { accessToken: long.access_token, expiresInSec: long.expires_in, userId: String(short.user_id), scopes: THREADS_SCOPES };
  }
  async refresh(accessToken: string) {
    const r = await this.call<{ access_token: string; expires_in: number }>("GET", "refresh_access_token", { grant_type: "th_refresh_token", access_token: accessToken }, "read");
    return { accessToken: r.access_token, expiresInSec: r.expires_in };
  }

  // ---- 投稿 ----
  async me(cred: ProviderCredential) {
    const r = await this.call<{ id: string; username: string }>("GET", `${VERSION}/me`, { fields: "id,username", access_token: cred.accessToken }, "read");
    return { id: String(r.id), username: r.username };
  }
  async createContainer(cred: ProviderCredential, input: PublishInput & { madeWithAi?: boolean }) {
    const p: Record<string, string> = { media_type: input.imageUrl ? "IMAGE" : "TEXT", text: input.text, access_token: cred.accessToken };
    if (input.imageUrl) {
      p.image_url = input.imageUrl;
      if (input.alt) p.alt_text = input.alt.slice(0, 1000);
    }
    if (input.madeWithAi) p.is_made_with_ai = "true";
    const r = await this.call<{ id: string }>("POST", `${VERSION}/${cred.remoteUserId}/threads`, p, "before_send");
    return { containerId: String(r.id) };
  }
  async containerStatus(cred: ProviderCredential, containerId: string) {
    const r = await this.call<{ status: string }>("GET", `${VERSION}/${containerId}`, { fields: "status,error_message", access_token: cred.accessToken }, "read");
    const s = r.status;
    if (s === "FINISHED" || s === "IN_PROGRESS" || s === "ERROR" || s === "EXPIRED" || s === "PUBLISHED") return s;
    return "IN_PROGRESS";
  }
  async publish(cred: ProviderCredential, containerId: string) {
    const r = await this.call<{ id: string }>("POST", `${VERSION}/${cred.remoteUserId}/threads_publish`, { creation_id: containerId, access_token: cred.accessToken }, "publish");
    return { remoteId: String(r.id) };
  }
  async recentPosts(cred: ProviderCredential, sinceIso: string): Promise<RemotePost[]> {
    const r = await this.call<{ data: { id: string; text?: string; timestamp: string }[] }>("GET", `${VERSION}/${cred.remoteUserId}/threads`, {
      fields: "id,text,timestamp", since: String(Math.floor(Date.parse(sinceIso) / 1000)), limit: "50", access_token: cred.accessToken,
    }, "read");
    return (r.data ?? []).map((x) => ({ remoteId: String(x.id), text: x.text ?? "", createdAt: new Date(x.timestamp.replace(/\+0000$/, "Z")).toISOString() }));
  }
  async postMetrics(cred: ProviderCredential, remoteId: string): Promise<PostMetrics> {
    const r = await this.call<{ data: { name: string; values?: { value: number }[]; total_value?: { value: number } }[] }>("GET", `${VERSION}/${remoteId}/insights`, {
      metric: "views,likes,replies,reposts,quotes", access_token: cred.accessToken,
    }, "read");
    const pick = (n: string) => {
      const m = r.data?.find((x) => x.name === n);
      const v = m?.values?.[0]?.value ?? m?.total_value?.value;
      return typeof v === "number" ? v : null; // 取得不能は NULL
    };
    return { views: pick("views"), likes: pick("likes"), replies: pick("replies"), reposts: pick("reposts"), quotes: pick("quotes") };
  }
  async accountMetrics(cred: ProviderCredential, date: string) {
    const since = Math.floor(Date.parse(`${date}T00:00:00+09:00`) / 1000);
    const until = since + 86_400;
    const fol = await this.call<{ data: { name: string; total_value?: { value: number } }[] }>("GET", `${VERSION}/${cred.remoteUserId}/threads_insights`, { metric: "followers_count", access_token: cred.accessToken }, "read").catch(() => null);
    const views = await this.call<{ data: { name: string; values?: { value: number; end_time?: string }[] }[] }>("GET", `${VERSION}/${cred.remoteUserId}/threads_insights`, {
      metric: "views", since: String(since), until: String(until), access_token: cred.accessToken,
    }, "read").catch(() => null);
    const followers = fol?.data?.find((x) => x.name === "followers_count")?.total_value?.value ?? null;
    const vs = views?.data?.find((x) => x.name === "views")?.values;
    return { followers, views: vs && vs.length ? vs.reduce((a, x) => a + (x.value ?? 0), 0) : null };
  }
}

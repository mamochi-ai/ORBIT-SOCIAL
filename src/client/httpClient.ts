/** 本番：/api を呼ぶ。接続失敗時にデモ値を混ぜない（エラーをそのまま表示）。 */
import type { Api, ApiMethod, OrbitClient } from "./api";
import { ClientError } from "./api";
import { ROUTES, type Route } from "./routes";

export function createHttpClient(base = "/api", fetchImpl: typeof fetch = (...a) => fetch(...a)): OrbitClient {
  const api = new Proxy({} as Api, {
    get(_t, name: string) {
      const r = ROUTES[name as ApiMethod] as Route | undefined;
      if (!r) return undefined;
      return async (...args: never[]) => {
        const { path, query, body } = r.encode(...args);
        const qs = query ? Object.entries(query).filter(([, v]) => v !== undefined && v !== null && v !== "").map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(String(v))}`).join("&") : "";
        let res: Response;
        try {
          res = await fetchImpl(base + path + (qs ? "?" + qs : ""), {
            method: r.verb,
            headers: body !== undefined ? { "content-type": "application/json" } : undefined,
            body: body !== undefined ? JSON.stringify(body) : undefined,
            credentials: "same-origin",
          });
        } catch {
          throw new ClientError({ code: "offline", message: "通信できません。オフライン中は下書きのみ編集できます", retryable: true });
        }
        if (path.endsWith(".csv") && res.ok) return res.text();
        const json = (await res.json().catch(() => null)) as { data?: unknown; error?: ClientError["e"] } | null;
        if (!res.ok || !json || json.error) throw new ClientError(json?.error ?? { code: "internal", message: `HTTP ${res.status}`, retryable: res.status >= 500 });
        return json.data;
      };
    },
  });
  return { mode: "production", api, demo: null, now: () => new Date() };
}

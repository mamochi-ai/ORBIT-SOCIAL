/** note RSS 取得：許可ホストのみ、リダイレクトも1回ずつ検査、サイズ上限あり。 */
import type { FeedFetcher } from "@/core/providers";
import { hostAllowed } from "@/domain/rss";
import { OrbitError } from "@/domain/errors";

export class SafeFeedFetcher implements FeedFetcher {
  constructor(private allowed: string[], private f: typeof fetch = (...a) => fetch(...a), private maxBytes = 2_000_000) {}
  async fetch(url: string) {
    let current = url;
    for (let hop = 0; hop < 4; hop++) {
      if (!hostAllowed(current, this.allowed)) throw new OrbitError("forbidden", "許可されていない取得先です");
      const res = await this.f(current, { redirect: "manual", signal: AbortSignal.timeout(15_000), headers: { accept: "application/rss+xml, application/xml" } });
      if (res.status >= 300 && res.status < 400) {
        const loc = res.headers.get("location");
        if (!loc) throw new OrbitError("validation", "リダイレクト先がありません");
        current = new URL(loc, current).toString();
        continue;
      }
      if (!res.ok) throw new OrbitError("internal", `RSSを取得できません（HTTP ${res.status}）`, true);
      const len = Number(res.headers.get("content-length") ?? 0);
      if (len > this.maxBytes) throw new OrbitError("validation", "RSSが大きすぎます");
      const text = await res.text();
      if (text.length > this.maxBytes) throw new OrbitError("validation", "RSSが大きすぎます");
      return text;
    }
    throw new OrbitError("validation", "リダイレクトが多すぎます");
  }
}

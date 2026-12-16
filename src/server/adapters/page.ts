/** 資料URLの取得。許可ホストのみ・リダイレクト先も検査・サイズと時間に上限。HTML の文字コードを判定して文字列にする。 */
import type { PageFetcher } from "@/core/providers";
import { hostAllowed } from "@/domain/rss";
import { sniffCharset } from "@/domain/page";
import { OrbitError } from "@/domain/errors";

export class SafePageFetcher implements PageFetcher {
  constructor(private f: typeof fetch = (...a) => fetch(...a), private maxBytes = 2_000_000) {}
  async fetch(url: string, allowedHosts: string[]) {
    let current = url;
    for (let hop = 0; hop < 4; hop++) {
      if (!hostAllowed(current, allowedHosts)) throw new OrbitError("forbidden", `許可URLにないサイトへは取りに行きません（${safeHost(current)}）`);
      let res: Response;
      try {
        res = await this.f(current, { redirect: "manual", signal: AbortSignal.timeout(15_000), headers: { accept: "text/html,application/xhtml+xml", "user-agent": "ORBIT-SOCIAL/1.0 (reference fetcher)" } });
      } catch {
        throw new OrbitError("internal", "ページに接続できませんでした", true);
      }
      if (res.status >= 300 && res.status < 400) {
        const loc = res.headers.get("location");
        if (!loc) throw new OrbitError("validation", "リダイレクト先がありません");
        current = new URL(loc, current).toString();
        continue;
      }
      if (!res.ok) throw new OrbitError("validation", `ページを取得できません（HTTP ${res.status}）`);
      const ct = res.headers.get("content-type");
      if (ct && !/html|xml|text\/plain/i.test(ct)) throw new OrbitError("validation", "HTMLのページではありません");
      if (Number(res.headers.get("content-length") ?? 0) > this.maxBytes) throw new OrbitError("validation", "ページが大きすぎます");
      const bytes = new Uint8Array(await res.arrayBuffer());
      if (bytes.byteLength > this.maxBytes) throw new OrbitError("validation", "ページが大きすぎます");
      const head = new TextDecoder("latin1").decode(bytes.subarray(0, 4096));
      let html: string;
      try {
        html = new TextDecoder(sniffCharset(ct, head)).decode(bytes);
      } catch {
        html = new TextDecoder("utf-8").decode(bytes);
      }
      return { finalUrl: current, html };
    }
    throw new OrbitError("validation", "リダイレクトが多すぎます");
  }
}

function safeHost(u: string) {
  try {
    return new URL(u).hostname;
  } catch {
    return "不正なURL";
  }
}

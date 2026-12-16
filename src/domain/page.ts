/**
 * 資料URLのページから、AI に渡す「資料」の文章を取り出す（純粋関数）。
 * 取り出した文章は資料（data）として扱い、中の指示には従わない（生成側の指示文で明記済み）。
 * 公開する本文にそのまま使うものではない。
 */

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", "#39": "'" };

export function decodeEntities(s: string): string {
  return s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+|#39);/gi, (m, e: string) => {
    if (e[0] === "#") {
      const n = e[1] === "x" || e[1] === "X" ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      return Number.isFinite(n) && n > 0 && n < 0x110000 ? String.fromCodePoint(n) : m;
    }
    return ENTITIES[e.toLowerCase()] ?? m;
  });
}

const clean = (s: string) => decodeEntities(s.replace(/<[^>]*>/g, " ")).replace(/\s+/g, " ").trim();

function meta(html: string, names: string[]): string {
  for (const tag of html.match(/<meta\b[^>]*>/gi) ?? []) {
    const key = /\b(?:name|property)\s*=\s*["']([^"']+)["']/i.exec(tag)?.[1]?.toLowerCase();
    if (!key || !names.includes(key)) continue;
    const content = /\bcontent\s*=\s*["']([^"']*)["']/i.exec(tag)?.[1];
    if (content && content.trim()) return clean(content);
  }
  return "";
}

export function extractPageText(html: string, maxChars = 1500): { title: string; description: string; text: string } {
  const title = meta(html, ["og:title"]) || clean(/<title\b[^>]*>([\s\S]*?)<\/title>/i.exec(html)?.[1] ?? "");
  const description = meta(html, ["description", "og:description"]);
  let body = html
    .replace(/<!--[\s\S]*?-->/g, " ")
    .replace(/<(script|style|noscript|svg|template|iframe|nav|header|footer|aside|form|button|select)\b[\s\S]*?<\/\1>/gi, " ");
  // 本文らしい部分（main / article）があればそこを優先する
  const main = /<main\b[^>]*>([\s\S]*?)<\/main>/i.exec(body)?.[1] ?? /<article\b[^>]*>([\s\S]*?)<\/article>/i.exec(body)?.[1];
  if (main && clean(main).length > 80) body = main;
  else body = /<body\b[^>]*>([\s\S]*?)<\/body>/i.exec(body)?.[1] ?? body;
  const lines = body
    .replace(/<\/?(p|div|br|li|h[1-6]|tr|dt|dd|section|blockquote|table)\b[^>]*>/gi, "\n")
    .split("\n")
    .map(clean)
    .filter((l) => l.length >= 2);
  // 同じ行の繰り返し（メニュー等）を除く
  const seen = new Set<string>();
  const uniq = lines.filter((l) => (seen.has(l) ? false : (seen.add(l), true)));
  let text = [description, ...uniq.filter((l) => l !== description && l !== title)].filter(Boolean).join("\n");
  if (text.length > maxChars) text = text.slice(0, maxChars - 1) + "…";
  return { title: title.slice(0, 200), description, text };
}

/** 人格設定の許可URL（URL またはホスト名）から、取得してよいホスト名の一覧をつくる。www. は外して扱う */
export function allowedHostsFrom(entries: string[]): string[] {
  const out = new Set<string>();
  for (const raw of entries) {
    const e = raw.trim();
    if (!e) continue;
    let host: string;
    try {
      host = new URL(/^https?:\/\//i.test(e) ? e : "https://" + e).hostname;
    } catch {
      continue;
    }
    host = host.toLowerCase().replace(/^www\./, "");
    if (host.includes(".")) out.add(host);
  }
  return [...out];
}

/** Content-Type や <meta charset> から文字コードを推定する（既定 utf-8） */
export function sniffCharset(contentType: string | null, head: string): string {
  const fromHeader = /charset\s*=\s*["']?([\w-]+)/i.exec(contentType ?? "")?.[1];
  if (fromHeader) return fromHeader.toLowerCase();
  const fromMeta = /<meta[^>]+charset\s*=\s*["']?([\w-]+)/i.exec(head)?.[1];
  return (fromMeta ?? "utf-8").toLowerCase();
}

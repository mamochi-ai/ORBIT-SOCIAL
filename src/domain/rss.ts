/** note RSS の解析と取得先検査。外部本文は資料として扱い、文中の指示には従わない。 */
export interface FeedItem {
  guid: string;
  url: string;
  title: string;
  excerpt: string;
}

const decode = (s: string) =>
  s
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1")
    .replace(/<[^>]+>/g, "")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&amp;/g, "&")
    .replace(/\s+/g, " ")
    .trim();
const tag = (xml: string, name: string) => {
  const m = new RegExp(`<${name}[^>]*>([\\s\\S]*?)</${name}>`).exec(xml);
  return m ? decode(m[1]!) : "";
};

export function parseRss(xml: string): FeedItem[] {
  const items = xml.match(/<item[\s>][\s\S]*?<\/item>/g) ?? [];
  return items
    .map((it) => {
      const url = tag(it, "link");
      return { guid: tag(it, "guid") || url, url, title: tag(it, "title"), excerpt: tag(it, "description").slice(0, 400) };
    })
    .filter((i) => i.url && i.guid);
}

export function canonicalUrl(u: string): string {
  const x = new URL(u);
  x.hash = "";
  for (const k of [...x.searchParams.keys()]) if (/^utm_|^fbclid$|^gclid$/.test(k)) x.searchParams.delete(k);
  return x.toString();
}

export function hostAllowed(url: string, allowed: string[]): boolean {
  try {
    const u = new URL(url);
    return u.protocol === "https:" && allowed.some((h) => u.hostname === h || u.hostname.endsWith("." + h));
  } catch {
    return false;
  }
}

/** 初回は既存記事を既読扱い、以降は未知のguid/URLのみ新着 */
export function newItems(items: FeedItem[], known: { guid: string; canonicalUrl: string }[], firstSync: boolean) {
  if (firstSync) return { fresh: [] as FeedItem[], markRead: items };
  const g = new Set(known.map((k) => k.guid)),
    u = new Set(known.map((k) => k.canonicalUrl));
  const fresh = items.filter((i) => !g.has(i.guid) && !u.has(canonicalUrl(i.url)));
  return { fresh, markRead: [] as FeedItem[] };
}

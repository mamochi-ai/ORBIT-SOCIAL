/** 投稿前検査。問題があれば flags を返し、状態は review（要確認）に戻す。 */
import type { Media, PersonaRules, Source } from "./types";
import { contentHash, similarity, SIMILAR_THRESHOLD } from "./text";

export type Flag =
  | "banned_word"
  | "unapproved_url"
  | "source_missing"
  | "sensitive_info"
  | "image_rights_unknown"
  | "alt_missing"
  | "similar_text"
  | "duplicate_text"
  | "too_long"
  | "empty";

export const FLAG_LABEL: Record<Flag, string> = {
  banned_word: "禁止語を含む",
  unapproved_url: "未許可のURL",
  source_missing: "出典が不足",
  sensitive_info: "機微情報の可能性",
  image_rights_unknown: "画像の権利が未確認",
  alt_missing: "代替文がない",
  similar_text: "過去投稿と類似（80%以上）",
  duplicate_text: "過去投稿と完全一致",
  too_long: "文字数超過",
  empty: "本文が空",
};

/** Threadsの本文上限は公式仕様で要再確認。アプリの検査値として保持（README「未確認項目」参照）。 */
export const MAX_TEXT_LENGTH = 500;

export interface CheckInput {
  text: string;
  media: Media | null;
  alt: string | null;
  sources: Source[];
  rules: Pick<PersonaRules, "bannedWords" | "allowedUrls">;
  recentTexts: { postId: string; text: string; hash: string }[]; // 他媒体を含む過去30日
  selfPostId?: string;
  needsSource?: boolean;
}
export interface CheckResult {
  flags: Flag[];
  blocking: boolean; // 完全一致は拒否
  similarTo: { postId: string; score: number }[];
  bannedHits: string[];
}

const URL_RE = /https?:\/\/[^\s)）」』]+/g;
const SENSITIVE = [
  /[\w.+-]+@[\w-]+\.[\w.]+/, // メール
  /0\d{1,4}-?\d{1,4}-?\d{3,4}/, // 電話
  /\d{3}-\d{4}/, // 郵便番号
  /(住所|本名|マイナンバー|口座番号|パスワード)/,
];

export function urlAllowed(url: string, allowed: string[]): boolean {
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return false;
  }
  if (u.protocol !== "https:") return false;
  return allowed.some((a) => {
    try {
      const p = new URL(a);
      return p.host === u.host && u.pathname.startsWith(p.pathname);
    } catch {
      return false;
    }
  });
}

export function checkContent(input: CheckInput): CheckResult {
  const flags = new Set<Flag>();
  const text = input.text.trim();
  if (!text) flags.add("empty");
  if (Array.from(text).length > MAX_TEXT_LENGTH) flags.add("too_long");
  const bannedHits = input.rules.bannedWords.filter((w) => w && text.includes(w));
  if (bannedHits.length) flags.add("banned_word");
  for (const url of text.match(URL_RE) ?? []) {
    if (!urlAllowed(url, input.rules.allowedUrls)) flags.add("unapproved_url");
  }
  if (input.needsSource && input.sources.length === 0) flags.add("source_missing");
  if (SENSITIVE.some((r) => r.test(text))) flags.add("sensitive_info");
  if (input.media) {
    if (input.media.rights === "unknown") flags.add("image_rights_unknown");
    if (!(input.alt ?? input.media.alt)?.trim()) flags.add("alt_missing");
  }
  const h = contentHash(text);
  let blocking = false;
  const similarTo: { postId: string; score: number }[] = [];
  for (const r of input.recentTexts) {
    if (r.postId === input.selfPostId) continue;
    if (r.hash === h) {
      blocking = true;
      flags.add("duplicate_text");
      similarTo.push({ postId: r.postId, score: 1 });
      continue;
    }
    const s = similarity(text, r.text);
    if (s >= SIMILAR_THRESHOLD) {
      flags.add("similar_text");
      similarTo.push({ postId: r.postId, score: Math.round(s * 100) / 100 });
    }
  }
  return { flags: [...flags], blocking, similarTo, bannedHits };
}

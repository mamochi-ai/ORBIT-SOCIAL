/** 本文の正規化・ハッシュ・類似度。 */
export function normalizeText(s: string): string {
  return s
    .normalize("NFKC")
    .toLowerCase()
    .replace(/https?:\/\/\S+/g, "")
    .replace(/[\s　]+/g, "")
    .replace(/[、。！？!?,.・「」『』（）()…ー〜~"'`]/g, "");
}

/** FNV-1a 64bit（同期・依存なし）。正規化本文の一致検出に使用。 */
export function contentHash(text: string, mediaId: string | null = null): string {
  const s = normalizeText(text) + "|" + (mediaId ?? "");
  let h1 = 0x811c9dc5,
    h2 = 0x01000193;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    h1 = Math.imul(h1 ^ c, 16777619) >>> 0;
    h2 = Math.imul(h2 ^ c, 2246822519) >>> 0;
  }
  return h1.toString(16).padStart(8, "0") + h2.toString(16).padStart(8, "0");
}
export const textHash = (text: string) => contentHash(text, null);

export function trigrams(s: string): Set<string> {
  const n = normalizeText(s);
  const out = new Set<string>();
  if (n.length < 3) {
    if (n) out.add(n);
    return out;
  }
  for (let i = 0; i + 3 <= n.length; i++) out.add(n.slice(i, i + 3));
  return out;
}

/** 文字3-gramのJaccard類似度（0..1） */
export function similarity(a: string, b: string): number {
  const A = trigrams(a),
    B = trigrams(b);
  if (!A.size && !B.size) return 1;
  let inter = 0;
  for (const x of A) if (B.has(x)) inter++;
  return inter / (A.size + B.size - inter);
}

export const SIMILAR_THRESHOLD = 0.8;
export const graphemeLength = (s: string) => Array.from(s).length;

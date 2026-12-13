/** CSV取込（account_slug,scheduled_at_jst,text,media_key,source_url）。全件下書きにする前に行別エラーと重複を返す。 */
import { parseJstDateTime } from "./time";
import { contentHash } from "./text";

export const CSV_COLUMNS = ["account_slug", "scheduled_at_jst", "text", "media_key", "source_url"] as const;

export function parseCsv(src: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [],
    cell = "",
    q = false;
  const s = src.replace(/^﻿/, "");
  for (let i = 0; i < s.length; i++) {
    const c = s[i]!;
    if (q) {
      if (c === '"' && s[i + 1] === '"') {
        cell += '"';
        i++;
      } else if (c === '"') q = false;
      else cell += c;
    } else if (c === '"') q = true;
    else if (c === ",") {
      row.push(cell);
      cell = "";
    } else if (c === "\n" || c === "\r") {
      if (c === "\r" && s[i + 1] === "\n") i++;
      row.push(cell);
      rows.push(row);
      row = [];
      cell = "";
    } else cell += c;
  }
  if (cell !== "" || row.length) {
    row.push(cell);
    rows.push(row);
  }
  return rows.filter((r) => r.some((c) => c.trim() !== ""));
}

export interface CsvRow {
  line: number;
  accountSlug: string;
  scheduledAt: string | null;
  text: string;
  mediaKey: string | null;
  sourceUrl: string | null;
  errors: string[];
  duplicateOf: number | "existing" | null;
}

export function validateCsv(
  src: string,
  ctx: { slugs: string[]; mediaKeys: string[]; existingHashes: Set<string> },
): { rows: CsvRow[]; headerError: string | null } {
  const all = parseCsv(src);
  const header = all[0]?.map((h) => h.trim());
  if (!header || CSV_COLUMNS.some((c, i) => header[i] !== c))
    return { rows: [], headerError: `1行目は ${CSV_COLUMNS.join(",")} にしてください` };
  const seen = new Map<string, number>();
  const rows = all.slice(1).map((cols, idx): CsvRow => {
    const line = idx + 2;
    const [slug = "", when = "", text = "", media = "", url = ""] = cols.map((c) => c.trim());
    const errors: string[] = [];
    if (cols.length !== CSV_COLUMNS.length) errors.push(`列数が${cols.length}です（5列）`);
    if (!ctx.slugs.includes(slug)) errors.push(`アカウント「${slug}」がありません`);
    let scheduledAt: string | null = null;
    if (when) {
      scheduledAt = parseJstDateTime(when);
      if (!scheduledAt) errors.push("日時は YYYY-MM-DD HH:MM（JST）で入力");
    }
    if (!text) errors.push("本文が空です");
    if (media && !ctx.mediaKeys.includes(media)) errors.push(`素材「${media}」が登録されていません`);
    if (url && !/^https:\/\//.test(url)) errors.push("出典URLは https のみ");
    const h = slug + ":" + contentHash(text);
    let duplicateOf: CsvRow["duplicateOf"] = null;
    if (ctx.existingHashes.has(contentHash(text))) duplicateOf = "existing";
    else if (seen.has(h)) duplicateOf = seen.get(h)!;
    else seen.set(h, line);
    return { line, accountSlug: slug, scheduledAt, text, mediaKey: media || null, sourceUrl: url || null, errors, duplicateOf };
  });
  return { rows, headerError: null };
}

/** 時刻ユーティリティ。表示と日付境界は常に Asia/Tokyo（UTC+9、夏時間なし）。 */
export const JST_OFFSET_MS = 9 * 3600_000;
export const MIN = 60_000;
export const HOUR = 3600_000;
export const DAY = 86_400_000;

export interface Clock {
  now(): Date;
}
export const systemClock: Clock = { now: () => new Date() };

/** デモ用の擬似時計。setで任意時刻、advanceで早送り。 */
export class FakeClock implements Clock {
  constructor(private t: number) {}
  now() {
    return new Date(this.t);
  }
  set(iso: string | number) {
    this.t = typeof iso === "number" ? iso : Date.parse(iso);
  }
  advance(ms: number) {
    this.t += ms;
  }
}

const pad = (n: number) => String(n).padStart(2, "0");

/** JSTの各要素 */
export function jstParts(d: Date | string | number) {
  const t = new Date(typeof d === "string" ? Date.parse(d) : d).getTime() + JST_OFFSET_MS;
  const u = new Date(t);
  return {
    y: u.getUTCFullYear(),
    m: u.getUTCMonth() + 1,
    d: u.getUTCDate(),
    hh: u.getUTCHours(),
    mm: u.getUTCMinutes(),
    dow: u.getUTCDay(),
  };
}
export const jstDate = (d: Date | string | number) => {
  const p = jstParts(d);
  return `${p.y}-${pad(p.m)}-${pad(p.d)}`;
};
export const jstMonth = (d: Date | string | number) => jstDate(d).slice(0, 7);
export const jstTime = (d: Date | string | number) => {
  const p = jstParts(d);
  return `${pad(p.hh)}:${pad(p.mm)}`;
};
export const jstMD = (d: Date | string | number) => {
  const p = jstParts(d);
  return `${p.m}/${p.d}`;
};
const DOW = ["日", "月", "火", "水", "木", "金", "土"];
export const dowLabel = (i: number) => DOW[i] ?? "";
export const jstLong = (d: Date | string | number) => {
  const p = jstParts(d);
  return `${p.y}年${p.m}月${p.d}日（${DOW[p.dow]}）`;
};
/** "2026-12-14" + "07:30" (JST) → ISO(UTC) */
export function fromJst(date: string, time = "00:00"): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date);
  const t = /^(\d{1,2}):(\d{2})$/.exec(time);
  if (!m || !t) throw new Error("invalid JST date/time");
  const ms = Date.UTC(+m[1]!, +m[2]! - 1, +m[3]!, +t[1]!, +t[2]!) - JST_OFFSET_MS;
  return new Date(ms).toISOString();
}
/** "2026-12-14 07:30" / "2026-12-14T07:30" 形式 */
export function parseJstDateTime(s: string): string | null {
  const m = /^(\d{4}-\d{2}-\d{2})[ T](\d{1,2}:\d{2})(?::\d{2})?$/.exec(s.trim());
  if (!m) return null;
  try {
    const iso = fromJst(m[1]!, m[2]!);
    return Number.isNaN(Date.parse(iso)) ? null : iso;
  } catch {
    return null;
  }
}
export const addDays = (date: string, n: number) => {
  const ms = Date.parse(date + "T00:00:00Z") + n * DAY;
  return new Date(ms).toISOString().slice(0, 10);
};
export const iso = (d: Date) => d.toISOString();

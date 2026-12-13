/** 定期実行（Supabase Cron など）からの呼び出し署名：HMAC-SHA256(timestamp + "." + body)、±5分。 */
import { createHmac, timingSafeEqual } from "node:crypto";

export const SIGNATURE_WINDOW_MS = 5 * 60_000;
export function sign(key: string, ts: string, body: string) {
  return createHmac("sha256", key).update(`${ts}.${body}`).digest("hex");
}
export function verifySignature(key: string | null, ts: string | null, sig: string | null, body: string, nowMs = Date.now()): boolean {
  if (!key || !ts || !sig || !/^\d+$/.test(ts)) return false;
  if (Math.abs(nowMs - Number(ts) * 1000) > SIGNATURE_WINDOW_MS) return false;
  const expected = Buffer.from(sign(key, ts, body), "hex");
  const got = Buffer.from(sig, "hex");
  return got.length === expected.length && timingSafeEqual(got, expected);
}

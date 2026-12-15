import { createHmac, timingSafeEqual } from "node:crypto";

const b64url = (s: string) => Buffer.from(s.replace(/-/g, "+").replace(/_/g, "/"), "base64");

/** Meta の signed_request（"署名.本文"、HMAC-SHA256・base64url）を検証し、本文を返す。不正なら null */
export function parseSignedRequest(signed: string | null | undefined, appSecret: string): { userId: string; issuedAt: number | null } | null {
  if (!signed || !appSecret) return null;
  const [sig, payload] = signed.split(".");
  if (!sig || !payload) return null;
  const expected = createHmac("sha256", appSecret).update(payload).digest();
  const given = b64url(sig);
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) return null;
  try {
    const body = JSON.parse(b64url(payload).toString("utf8")) as { algorithm?: string; user_id?: string | number; issued_at?: number };
    if (String(body.algorithm ?? "").toUpperCase() !== "HMAC-SHA256" || body.user_id === undefined) return null;
    return { userId: String(body.user_id), issuedAt: body.issued_at ?? null };
  } catch {
    return null;
  }
}

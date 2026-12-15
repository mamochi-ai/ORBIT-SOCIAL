import { createHmac } from "node:crypto";
import { describe, expect, it } from "vitest";
import { parseSignedRequest } from "@/server/metaSigned";

const enc = (b: Buffer | string) => Buffer.from(b).toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
function sign(body: object, secret: string) {
  const payload = enc(JSON.stringify(body));
  return enc(createHmac("sha256", secret).update(payload).digest()) + "." + payload;
}

describe("Meta signed_request", () => {
  it("正しい署名なら user_id を返す", () => {
    expect(parseSignedRequest(sign({ algorithm: "HMAC-SHA256", user_id: "123", issued_at: 1 }, "s3"), "s3")).toEqual({ userId: "123", issuedAt: 1 });
  });
  it("署名違い・形式違い・秘密未設定は拒否する", () => {
    const sr = sign({ algorithm: "HMAC-SHA256", user_id: "123" }, "s3");
    expect(parseSignedRequest(sr, "other")).toBeNull();
    expect(parseSignedRequest("abc", "s3")).toBeNull();
    expect(parseSignedRequest(sr, "")).toBeNull();
    expect(parseSignedRequest(sign({ algorithm: "none", user_id: "1" }, "s3"), "s3")).toBeNull();
  });
});

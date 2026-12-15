import { describe, expect, it } from "vitest";
import { authErrorMessage, normalizeOtp, readAuthError } from "@/ui/pages/Onboarding";

describe("ログイン失敗理由の表示", () => {
  it("アプリ・Supabase のどちらの形式でも理由を読む", () => {
    expect(readAuthError({ search: "?authError=no_code", hash: "" })).toBe("no_code");
    expect(readAuthError({ search: "", hash: "#error=access_denied&error_code=otp_expired" })).toBe("otp_expired");
    expect(readAuthError({ search: "", hash: "#/accounts" })).toBeNull();
  });
  it("理由ごとに次の行動を日本語で示す", () => {
    expect(authErrorMessage("otp_expired")).toContain("期限が切れて");
    expect(authErrorMessage("bad_code_verifier")).toContain("同じブラウザ");
    expect(authErrorMessage("no_code")).toContain("Redirect URLs");
    expect(authErrorMessage("other")).toContain("other");
  });
  it("確認コードは全角や空白が混じっても半角数字にする", () => {
    expect(normalizeOtp(" １２３ 456 ")).toBe("123456");
  });
});

"use client";
/** 初回設定：ログイン、デモ／本番、タイムゾーン、連携。 */
import { useEffect, useState } from "react";
import { Img, Notice, Field } from "../kit";
import { createHttpClient } from "@/client/httpClient";
import { ClientError } from "@/client/api";

export interface ConfigStatus {
  ready: boolean;
  signedIn: boolean;
  missing: string[];
  threads: boolean;
  ai: boolean;
  cron: boolean;
}

export function Onboarding({ initialMode, config, onChoose, onProductionReady }: {
  initialMode: "demo" | "production" | null;
  config: ConfigStatus | null;
  onChoose: (m: "demo" | "production") => void;
  onProductionReady: () => void;
}) {
  const [mode, setMode] = useState<"demo" | "production">(initialMode ?? "demo");
  const [email, setEmail] = useState("");
  const [msg, setMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [code, setCode] = useState("");
  const prodChosen = initialMode === "production";

  // メールのリンクから戻ったときの失敗理由を表示し、アドレス欄から消す
  useEffect(() => {
    const reason = readAuthError(window.location);
    if (!reason) return;
    setMsg(authErrorMessage(reason));
    const u = new URL(window.location.href);
    for (const k of ["authError", "error", "error_code", "error_description"]) u.searchParams.delete(k);
    window.history.replaceState(null, "", u.pathname + u.search + (/error/.test(u.hash) ? "" : u.hash));
  }, []);

  async function browserAuth() {
    const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
    const key = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
    if (!url || !key) throw new Error("Supabase の公開設定が未設定です");
    const { createBrowserClient } = await import("@supabase/ssr");
    return createBrowserClient(url, key).auth;
  }
  /** メールに書かれた確認コードでログインする（リンクを開くブラウザに左右されない） */
  async function verifyCode() {
    setBusy(true);
    setMsg(null);
    try {
      const auth = await browserAuth();
      const { error } = await auth.verifyOtp({ email: email.trim(), token: normalizeOtp(code), type: "email" });
      if (error) throw error;
      window.location.reload();
    } catch (e) {
      const err = e as Error & { status?: number; code?: string };
      setMsg(/expired|invalid/i.test(`${err.code ?? ""} ${err.message}`)
        ? "確認コードが違うか、期限切れです。一番新しいメールのコードを入力してください。"
        : `ログインできません：${err.message}`);
    } finally {
      setBusy(false);
    }
  }
  async function sendLink() {
    setBusy(true);
    setMsg(null);
    try {
      const auth = await browserAuth();
      const { error } = await auth.signInWithOtp({ email, options: { emailRedirectTo: `${location.origin}/auth/callback`, shouldCreateUser: true } });
      if (error) throw error;
      setMsg("ログイン用のメールを送りました。メールに書かれた確認コードを下に入力するか、リンクを開いてください。");
    } catch (e) {
      const err = e as Error & { status?: number };
      const limited = err.status === 429 || /rate limit/i.test(err.message);
      setMsg(limited
        ? "ログインリンクの送信回数が上限に達しました。すでに届いたメールがあればそのリンクを開いてください。届いていなければ、約1時間待ってから1回だけ送り直してください。"
        : `ログインできません：${err.message}`);
    } finally {
      setBusy(false);
    }
  }
  async function createWorkspace() {
    setBusy(true);
    try {
      await createHttpClient().api.setupWorkspace({ timezone: "Asia/Tokyo" });
      onProductionReady();
    } catch (e) {
      setMsg(e instanceof ClientError ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="onboard">
      <div className="card stack">
        <Img id="wordmark" alt="ORBIT SOCIAL" className="wordmark" />
        <div className="row" style={{ justifyContent: "flex-start" }}>
          <Img id="register" className="icon64" decorative />
          <div>
            <h1 style={{ fontSize: 20 }}>初回設定</h1>
            <small>ログイン → デモ／本番 → タイムゾーン → 連携</small>
          </div>
        </div>
        {!prodChosen && (
          <>
            <div className="choice" role="radiogroup" aria-label="利用モード">
              <button role="radio" aria-checked={mode === "demo"} className={mode === "demo" ? "sel" : ""} onClick={() => setMode("demo")}>
                <Img id="robot" className="icon48" decorative />
                <b>デモで試す</b>
                <small>外部接続・課金なし。5媒体のサンプルで全機能を操作できます</small>
              </button>
              <button role="radio" aria-checked={mode === "production"} className={mode === "production" ? "sel" : ""} onClick={() => setMode("production")}>
                <Img id="setup" className="icon48" decorative />
                <b>本番で始める</b>
                <small>0件・自動化停止・有料AI予算0円から開始</small>
              </button>
            </div>
            <Field label="タイムゾーン">
              <select className="input" value="Asia/Tokyo" disabled aria-describedby="tzhint">
                <option>Asia/Tokyo（日本時間）</option>
              </select>
            </Field>
            <button className="primary" onClick={() => onChoose(mode)} data-testid="start">
              {mode === "demo" ? "デモを開始" : "本番の設定へ進む"}
            </button>
          </>
        )}
        {prodChosen && (
          <>
            {config && !config.ready && (
              <Notice icon="quota" kind="bad">
                <b>設定不足のため本番を開始できません</b>
                <ul style={{ margin: "6px 0", paddingLeft: 18 }}>
                  {config.missing.map((m) => (
                    <li key={m}>{m}</li>
                  ))}
                </ul>
                <small>デモの数値は表示しません。README の「本番の初回接続」を参照してください。</small>
              </Notice>
            )}
            {config?.ready && !config.signedIn && (
              <div className="stack">
                <div className="row" style={{ justifyContent: "flex-start" }}>
                  <Img id="login" className="icon64" decorative />
                  <b>ログイン</b>
                </div>
                <Field label="メールアドレス">
                  <input type="email" value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="email" />
                </Field>
                <button className="primary" disabled={busy || !email.includes("@")} onClick={sendLink}>ログインリンクを送る</button>
                <Field label="メールの確認コード（数字）">
                  <input inputMode="numeric" autoComplete="one-time-code" value={code} onChange={(e) => setCode(e.target.value)} />
                </Field>
                <button className="primary" disabled={busy || !email.includes("@") || normalizeOtp(code).length < 6} onClick={verifyCode}>コードでログイン</button>
              </div>
            )}
            {config?.ready && config.signedIn && (
              <div className="stack">
                <p>ログイン済みです。初期設定（0件・自動化停止・有料AI予算0円）を作成します。</p>
                <button className="primary" disabled={busy} onClick={createWorkspace}>初期設定を作成</button>
              </div>
            )}
            {msg && <p role="status">{msg}</p>}
            <button className="ghost" onClick={() => onChoose("demo")}>デモに切り替える</button>
          </>
        )}
      </div>
    </div>
  );
}

/** URL（?authError= または Supabase が付ける #error_code= / ?error_code=）から失敗理由を取り出す */
export function readAuthError(loc: { search: string; hash: string }): string | null {
  const q = new URLSearchParams(loc.search);
  const h = new URLSearchParams(loc.hash.replace(/^#/, ""));
  return q.get("authError") ?? q.get("error_code") ?? h.get("error_code") ?? q.get("error") ?? h.get("error");
}

/** ログイン失敗理由を、次に何をすればよいか分かる日本語にする */
export function authErrorMessage(reason: string): string {
  const r = reason.toLowerCase();
  if (r.includes("expired") || r === "access_denied")
    return "ログインリンクの期限が切れているか、すでに使われています。もう一度「ログインリンクを送る」を押し、届いた新しいメールのリンクを開いてください。";
  if (r.includes("verifier") || r.includes("pkce") || r === "bad_code_verifier" || r === "flow_state_not_found")
    return "ログインを完了できませんでした。リンクは「ログインリンクを送る」を押したのと同じブラウザ（例：iPad の Safari）で開く必要があります。メールのリンクを長押しして「Safari で開く」を選んでください。必要なら送り直してください。";
  if (r === "no_code")
    return "ログインリンクの情報を受け取れませんでした。Supabase の Authentication → URL Configuration の Redirect URLs に、このサイトの /auth/callback が登録されているか確認してください。";
  if (r === "not_configured") return "サーバーの Supabase 設定が未完了のため、ログインできません。";
  return `ログインを完了できませんでした（${reason}）。もう一度「ログインリンクを送る」からやり直してください。`;
}

/** 確認コードの空白や全角数字を取り除き、半角数字だけにする */
export function normalizeOtp(raw: string): string {
  return raw.replace(/[０-９]/g, (d) => String.fromCharCode(d.charCodeAt(0) - 0xfee0)).replace(/\D/g, "");
}

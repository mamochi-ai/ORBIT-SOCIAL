"use client";
/** 設定：接続、予算、全停止、履歴、削除。デモでは仮想時刻・障害再現・リセット。 */
import { useState } from "react";
import { useOrbit, useLoad } from "../state";
import { Img, Field, Notice, Modal, RunState } from "../kit";
import { switchMode } from "../App";
import { fromJst, jstDate, jstTime, MIN, HOUR, DAY } from "@/domain/time";
import type { AssetId } from "@/domain/assets";
import type { InjectedFailure } from "@/demo/fakes";

const FAILURES: [string, InjectedFailure | null][] = [
  ["障害なし", null],
  ["認可切れ（次の送信）", { op: "createContainer", kind: "auth" }],
  ["アカウント不一致（次の送信）", { op: "publish", kind: "account_mismatch" }],
  ["画像取得失敗（次の送信）", { op: "createContainer", kind: "media" }],
  ["一時障害・未送信（次の送信）", { op: "createContainer", kind: "transient_unsent", retryAfterMs: 60_000 }],
  ["公開直後に通信切断（次の送信）", { op: "publish", kind: "ambiguous_after_publish" }],
];

export function Settings() {
  const { client, workspace, accounts, version, run, refresh, toast, select, go } = useOrbit();
  const budget = useLoad(() => client.api.budgetStatus(), [client, version]);
  const audit = useLoad(() => client.api.auditLog(50), [client, version]);
  const [cap, setCap] = useState(String(workspace.monthlyCapYen));
  const [stopResult, setStopResult] = useState<string | null>(null);
  const [del, setDel] = useState<string | null>(null);
  const [delText, setDelText] = useState("");
  const now = client.now();
  const [date, setDate] = useState(jstDate(now));
  const [time, setTime] = useState(jstTime(now));
  const [fail, setFail] = useState(0);
  const b = budget.data;
  const usage = b && b.capYen > 0 ? (b.settledYen + b.reservedYen) / b.capYen : 0;

  async function advance(ms: number | null) {
    if (!client.demo) return;
    const target = ms === null ? fromJst(date, time) : new Date(client.demo.now().getTime() + ms).toISOString();
    if (target < client.demo.now().toISOString()) return toast("仮想時刻は戻せません。デモをリセットしてください", "bad");
    const r = await client.demo.advanceTo(target);
    toast(`仮想時刻を ${jstDate(target)} ${jstTime(target)} に進めました（公開 ${r.published}件・保留 ${r.held}件・結果不明 ${r.unknown}件）`);
    refresh();
  }

  return (
    <div className="stack">
      {client.demo && (
        <article aria-labelledby="demo-h" data-testid="demo-controls">
          <div className="row">
            <h2 id="demo-h">デモの操作</h2>
            <small className="pill demo">外部送信 {client.demo.networkSends()}件・模擬公開要求 {client.demo.mockPublishRequests()}件</small>
          </div>
          <p className="muted">仮想時刻：<b data-testid="virtual-now">{jstDate(now)} {jstTime(now)}</b>（JST）。時刻を進めると、毎分のワーカーと同じ処理で模擬公開します。</p>
          <div className="demobar">
            <button className="ghost" onClick={() => advance(MIN)} data-testid="plus-1m">+1分</button>
            <button className="ghost" onClick={() => advance(HOUR)}>+1時間</button>
            <button className="ghost" onClick={() => advance(DAY)}>+1日</button>
            <input type="date" value={date} onChange={(e) => setDate(e.target.value)} aria-label="移動先の日付" style={{ maxWidth: 170 }} data-testid="clock-date" />
            <input type="time" value={time} onChange={(e) => setTime(e.target.value)} aria-label="移動先の時刻" style={{ maxWidth: 120 }} data-testid="clock-time" />
            <button className="primary" onClick={() => advance(null)} data-testid="clock-go">この日時へ進める</button>
          </div>
          <div className="demobar mt">
            <label className="field" style={{ margin: 0 }}>
              <span>障害の再現（模擬）</span>
              <select className="input" value={fail} onChange={(e) => setFail(Number(e.target.value))} data-testid="failure">
                {FAILURES.map(([l], i) => <option key={l} value={i}>{l}</option>)}
              </select>
            </label>
            <button className="ghost" disabled={!FAILURES[fail]![1]} onClick={() => { client.demo!.inject(FAILURES[fail]![1]!); toast(`次の送信で「${FAILURES[fail]![0]}」を再現します`); }}>注入</button>
            <button className="danger right" onClick={async () => { await client.demo!.reset(); location.reload(); }} data-testid="demo-reset">デモをリセット</button>
          </div>
        </article>
      )}

      <div className="grid">
        <article aria-labelledby="stop-h">
          <div className="row">
            <h2 id="stop-h">自動化の全停止</h2>
            <RunState running={!workspace.globalStop} label={workspace.globalStop ? "全体停止中" : "稼働中"} />
          </div>
          <p className="muted">停止すると予約は保留になります。処理中の送信は撤回できません。再開しても過去分を一括送信しません（保留分は選んで再予約）。</p>
          <div className="actions">
            {workspace.globalStop ? (
              <button className="primary" data-testid="resume-all" onClick={async () => { const r = await run(() => client.api.resume("all")); if (r) setStopResult(`再開しました。保留中 ${r.held}件は自動送信されません。投稿予定から選んで再予約してください。処理中 ${r.inFlight}件。`); }}>
                全体を再開
              </button>
            ) : (
              <button className="danger" data-testid="stop-all" onClick={async () => { const r = await run(() => client.api.stop("all", "手動停止")); if (r) setStopResult(`停止しました。保留 ${r.held}件／処理中 ${r.inFlight}件（撤回不可）／公開済み ${r.published}件（確定）`); }}>
                すべて停止
              </button>
            )}
          </div>
          {stopResult && <p role="status" className="mt">{stopResult}</p>}
        </article>
        <article aria-labelledby="budget-h">
          <div className="row">
            <h2 id="budget-h">有料AIの予算</h2>
            {b?.warn && <span className="state warn"><Img id="quota" decorative />80%到達</span>}
          </div>
          <Field label="月の上限（円、JST基準。0なら有料処理を呼びません）">
            <input type="text" inputMode="numeric" pattern="[0-9]*" value={cap} onFocus={(e) => e.currentTarget.select()} onChange={(e) => setCap(e.target.value.replace(/[０-９]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xfee0)).replace(/[^0-9]/g, ""))} />
          </Field>
          {b && (
            <>
              <div className={`bar ${b.warn ? "warn" : ""}`} role="meter" aria-valuemin={0} aria-valuemax={b.capYen} aria-valuenow={b.settledYen + b.reservedYen} aria-label="今月の使用額">
                <i style={{ width: `${Math.min(100, usage * 100)}%` }} />
              </div>
              <small>{b.month}：確定 {b.settledYen}円＋予約中 {b.reservedYen}円／上限 {b.capYen}円</small>
            </>
          )}
          <label className="check"><input type="checkbox" checked={workspace.aiTextEnabled} onChange={(e) => run(() => client.api.updateSettings({ aiTextEnabled: e.target.checked }, workspace.version), "保存しました")} />文章生成（APIモード）{client.mode === "demo" && "※デモは外部送信なしの0円生成"}</label>
          <label className="check"><input type="checkbox" checked={workspace.aiImageEnabled} onChange={(e) => run(() => client.api.updateSettings({ aiImageEnabled: e.target.checked }, workspace.version), "保存しました")} disabled={client.mode === "demo"} />画像生成（APIモード）{client.mode === "demo" && "※デモでは利用不可"}</label>
          <button className="primary" onClick={() => run(() => client.api.updateSettings({ monthlyCapYen: Math.max(0, Math.floor(Number(cap) || 0)) }, workspace.version), "予算を保存しました")}>予算を保存</button>
        </article>
      </div>

      <article aria-labelledby="conn-h">
        <h2 id="conn-h">接続</h2>
        <table className="data mt">
          <thead><tr><th>アカウント</th><th>Threads</th><th>レベル</th><th>予約送信</th><th></th></tr></thead>
          <tbody>
            {accounts.map((a) => (
              <tr key={a.id}>
                <td><span className="row" style={{ gap: 8, justifyContent: "flex-start" }}><Img id={a.avatar as AssetId} className="status-icon" decorative />{a.name}</span></td>
                <td>{a.connectionState === "connected" ? `@${a.handle}` : a.connectionState === "expired" ? "認可切れ" : "未連携"}</td>
                <td>Lv.{a.level}</td>
                <td>{a.autoSend ? "ON" : "OFF"}</td>
                <td>
                  <button className="link" onClick={() => { select(a.id); go("accounts"); }}>設定 ›</button>
                  <button className="link" style={{ color: "#ffb3bd", marginLeft: 8 }} onClick={() => { setDel(a.id); setDelText(""); }}>削除</button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </article>

      <article aria-labelledby="audit-h">
        <h2 id="audit-h">履歴（監査ログ）</h2>
        <small className="muted">秘密情報・トークン付きURL・本文全文は記録しません。</small>
        <div style={{ overflowX: "auto", maxHeight: 360 }}>
          <table className="data">
            <thead><tr><th>日時</th><th>操作</th><th>対象</th><th>版</th></tr></thead>
            <tbody>
              {(audit.data ?? []).map((e) => (
                <tr key={e.id}><td className="nowrap">{jstDate(e.occurredAt)} {jstTime(e.occurredAt)}</td><td>{e.action}</td><td>{e.target.slice(0, 8)}</td><td>{e.revision ?? "—"}</td></tr>
              ))}
            </tbody>
          </table>
        </div>
      </article>

      <article aria-labelledby="app-h">
        <div className="row" style={{ justifyContent: "flex-start" }}>
          <Img id="app-icon" className="icon64" alt="ORBIT SOCIAL のホームアイコン" />
          <div>
            <h2 id="app-h">アプリ</h2>
            <small>モード：{client.mode === "demo" ? "デモ（データはこの端末のブラウザ内のみ）" : "本番"}</small>
          </div>
        </div>
        <div className="actions mt">
          <button className="ghost" onClick={() => switchMode(client.mode === "demo" ? "production" : "demo")}>{client.mode === "demo" ? "本番に切り替える" : "デモに切り替える"}</button>
          <button className="ghost" onClick={() => switchMode(null)}>初回設定に戻る</button>
        </div>
      </article>

      <Modal open={!!del} onClose={() => setDel(null)} title="アカウントの削除">
        <Notice icon="failed" kind="bad">設定・下書き・分析データを削除します。公開済みの投稿はThreadsからは削除されません。</Notice>
        <Field label="確認のため「削除」と入力"><input value={delText} onChange={(e) => setDelText(e.target.value)} /></Field>
        <button className="danger" disabled={delText !== "削除"} onClick={async () => { await run(() => client.api.deleteAccount(del!), "削除しました"); setDel(null); select(null); }}>削除する</button>
      </Modal>
    </div>
  );
}

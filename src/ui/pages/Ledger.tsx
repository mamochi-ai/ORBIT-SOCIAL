"use client";
/** 収支：日付、媒体、売上、費用、通貨、換算レート → 円ベースの月次差額。未換算分と推計額を分離。記録のみ（自動の入金・契約はしない）。 */
import { useState } from "react";
import { useOrbit, useLoad } from "../state";
import { Img, Field, Notice, Empty } from "../kit";

const yen = (s: string) => `${Number(s).toLocaleString("ja-JP")}円`;

export function Ledger() {
  const { client, version, run, accounts } = useOrbit();
  const d = useLoad(() => client.api.ledger(), [client, version]);
  const today = client.now().toISOString().slice(0, 10);
  const [f, setF] = useState({ date: today, medium: "", kind: "revenue" as "revenue" | "cost", amount: "", currency: "JPY", rate: "", estimated: false, memo: "", accountId: "" });
  return (
    <div className="stack">
      <article>
        <div className="row" style={{ justifyContent: "flex-start" }}>
          <Img id="revenue" className="icon64" decorative />
          <div>
            <h2>収支の記録</h2>
            <small>記録専用です。広告契約や入金を自動で行いません。</small>
          </div>
        </div>
      </article>
      {(d.data?.months ?? []).map((m) => (
        <article key={m.month} aria-label={`${m.month}の収支`}>
          <div className="row">
            <h2>{m.month.replace("-", "年")}月</h2>
            {Number(m.diffYen) > 0 && <span className="state ok"><Img id="monetized" decorative />黒字</span>}
          </div>
          <div className="cols3 mt">
            <div className="kpi"><small>売上（確定）</small><b>{yen(m.revenueYen)}</b></div>
            <div className="kpi"><small>費用（確定）</small><b>{yen(m.costYen)}</b></div>
            <div className="kpi"><small>差額</small><b className={Number(m.diffYen) >= 0 ? "ok" : "bad"}>{Number(m.diffYen) >= 0 ? "+" : ""}{yen(m.diffYen)}</b></div>
          </div>
          {(Number(m.estimatedRevenueYen) > 0 || Number(m.estimatedCostYen) > 0) && <p className="muted">推計（差額に含めない）：売上 {yen(m.estimatedRevenueYen)}／費用 {yen(m.estimatedCostYen)}</p>}
          {m.unconverted.length > 0 && <p className="warn">未換算（差額に含めない）：{m.unconverted.map((u) => `${u.currency} ${u.amount}（${u.count}件）`).join("、")}。換算レートを入力してください。</p>}
        </article>
      ))}
      {d.data && d.data.entries.length === 0 && <Empty icon="revenue" title="記録はまだありません" />}
      <article>
        <h2>記録を追加</h2>
        <div className="cols3">
          <Field label="日付"><input type="date" value={f.date} onChange={(e) => setF({ ...f, date: e.target.value })} /></Field>
          <Field label="媒体・取引先"><input value={f.medium} onChange={(e) => setF({ ...f, medium: e.target.value })} /></Field>
          <Field label="種別">
            <select className="input" value={f.kind} onChange={(e) => setF({ ...f, kind: e.target.value as "revenue" | "cost" })}><option value="revenue">売上</option><option value="cost">費用</option></select>
          </Field>
          <Field label="金額"><input inputMode="decimal" value={f.amount} onChange={(e) => setF({ ...f, amount: e.target.value })} /></Field>
          <Field label="通貨"><input value={f.currency} maxLength={3} onChange={(e) => setF({ ...f, currency: e.target.value.toUpperCase() })} /></Field>
          <Field label="換算レート（1通貨あたり円）" hint="空欄なら未換算として別表示"><input inputMode="decimal" value={f.rate} disabled={f.currency === "JPY"} onChange={(e) => setF({ ...f, rate: e.target.value })} /></Field>
          <Field label="アカウント（任意）">
            <select className="input" value={f.accountId} onChange={(e) => setF({ ...f, accountId: e.target.value })}>
              <option value="">全体</option>
              {accounts.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
            </select>
          </Field>
          <Field label="メモ"><input value={f.memo} onChange={(e) => setF({ ...f, memo: e.target.value })} /></Field>
        </div>
        <label className="check"><input type="checkbox" checked={f.estimated} onChange={(e) => setF({ ...f, estimated: e.target.checked })} />推計額（未確定）として記録</label>
        <button className="primary" disabled={!f.medium || !f.amount} onClick={() => run(() => client.api.addLedger({ ...f, rate: f.rate || null, accountId: f.accountId || null }), "記録しました")}>記録する</button>
      </article>
      <article>
        <h2>明細</h2>
        <div style={{ overflowX: "auto" }}>
          <table className="data">
            <thead><tr><th>日付</th><th>媒体</th><th>種別</th><th>金額</th><th>円換算</th><th>区分</th></tr></thead>
            <tbody>
              {(d.data?.entries ?? []).map((e) => (
                <tr key={e.id}>
                  <td>{e.date}</td><td>{e.medium}</td><td>{e.kind === "revenue" ? "売上" : "費用"}</td>
                  <td>{e.currency} {e.amount}</td><td>{e.yen === null ? "未換算" : yen(e.yen)}</td><td>{e.estimated ? "推計" : "確定"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </article>
      <Notice icon="quota" kind="info">AI APIの費用は ChatGPT の契約とは別請求です。月次の上限は設定画面の予算で管理します（JST基準）。</Notice>
    </div>
  );
}

"use client";
/** 企画：週次候補、根拠URL、試作10件、採用／保留／却下。採用で未接続・停止の設定だけを作る。 */
import { useOrbit, useLoad } from "../state";
import { Img, Notice, Empty } from "../kit";

const DECISION = { pending: "未決定", adopted: "採用", held: "保留", rejected: "却下" } as const;

export function Pitches() {
  const { client, version, run, accounts, go, select } = useOrbit();
  const list = useLoad(() => client.api.pitches(), [client, version]);
  return (
    <div className="stack">
      <article className="tip" style={{ minHeight: 140 }}>
        <Img id="discover" decorative />
        <h2>今週のジャンル候補</h2>
        <p>既存の企画と異なる3候補です。調査データがないものは「未調査」と表示し、架空の市場評価は出しません。SNSアカウントの開設は本人が行います。</p>
      </article>
      {list.data?.length === 0 && <Empty icon="discover" title="候補はまだありません" />}
      {(list.data ?? []).map((p) => {
        const created = accounts.find((a) => a.id === p.createdAccountId);
        return (
          <article key={p.id} aria-label={`企画：${p.topic}`}>
            <div className="row">
              <div className="row" style={{ gap: 10 }}>
                <Img id="launch" className="icon64" decorative />
                <div>
                  <h2>{p.topic}</h2>
                  <small>{p.week}／対象読者：{p.audience}</small>
                </div>
              </div>
              <span className={`chip ${p.decision === "adopted" ? "ok" : p.decision === "rejected" ? "bad" : ""}`}>{DECISION[p.decision]}</span>
            </div>
            {!p.researched && <Notice icon="collecting" kind="info">未調査：競合の根拠・確認日はまだありません。</Notice>}
            <table className="data mt">
              <tbody>
                <tr><td>根拠</td><td style={{ textAlign: "left" }}>{p.evidence.length ? p.evidence.map((e) => <div key={e.url}><a href={e.url} rel="noreferrer noopener" target="_blank" style={{ color: "#c3bcff" }}>{e.url}</a>（確認 {e.checkedAt.slice(0, 10)}）</div>) : "—（未調査）"}</td></tr>
                <tr><td>継続できるテーマ</td><td style={{ textAlign: "left" }}>{p.sustainability}</td></tr>
                <tr><td>制作負荷</td><td style={{ textAlign: "left" }}>{p.effort}</td></tr>
                <tr><td>収益化仮説</td><td style={{ textAlign: "left" }}>{p.monetization}</td></tr>
                <tr><td>リスク</td><td style={{ textAlign: "left" }}>{p.risks}</td></tr>
              </tbody>
            </table>
            <details className="mt" open={p.decision === "adopted"}>
              <summary>投稿例 {p.samples.length}件</summary>
              <ol data-testid="samples">
                {p.samples.map((s, i) => <li key={i} style={{ lineHeight: 1.9 }}>{s}</li>)}
              </ol>
            </details>
            {p.decision !== "adopted" ? (
              <div className="actions mt">
                <button className="primary" onClick={() => run(() => client.api.decidePitch(p.id, "adopted", { slug: `pitch-${p.id.slice(-6)}`, avatar: "launch" }), "採用しました。未接続・停止の設定を作成しました")}>採用</button>
                <button className="ghost" onClick={() => run(() => client.api.decidePitch(p.id, "held"), "保留にしました")}>保留</button>
                <button className="danger" onClick={() => run(() => client.api.decidePitch(p.id, "rejected"), "却下しました")}>却下</button>
              </div>
            ) : (
              created && (
                <p className="mt">
                  作成した設定：<b>{created.name}</b>（未接続・一時停止）
                  <button className="link" onClick={() => { select(created.id); go("accounts"); }}>アカウントで確認 ›</button>
                </p>
              )
            )}
          </article>
        );
      })}
    </div>
  );
}

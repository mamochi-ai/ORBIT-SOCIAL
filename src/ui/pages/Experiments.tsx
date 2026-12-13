"use client";
/** 実験：仮説、変更する1要素、主指標、期間、件数 → A/B割当、集計、保留理由、方針への適用と元に戻す */
import { useState } from "react";
import { useOrbit, useLoad } from "../state";
import { Img, Field, Notice, Empty } from "../kit";
import type { Experiment } from "@/domain/types";
import type { AssetId } from "@/domain/assets";
import { jstDate } from "@/domain/time";

export function Experiments() {
  const { client, accounts, selected, version, run } = useOrbit();
  const list = useLoad(() => client.api.experiments(), [client, version]);
  const [form, setForm] = useState({ hypothesis: "", variable: "画像の有無", armA: "画像あり", armB: "画像なし", days: 14, minN: 10 });
  const acc = accounts.find((a) => a.id === selected);
  const exps = (list.data ?? []).filter((e) => !selected || e.accountId === selected).sort((a, b) => b.startAt.localeCompare(a.startAt));
  return (
    <div className="stack">
      <article>
        <div className="row" style={{ justifyContent: "flex-start" }}>
          <Img id="experiment" className="icon64" decorative />
          <div>
            <h2>A/B実験</h2>
            <small>同一媒体で1要素だけ変更し、曜日と時間帯を均等に割り当てます。各群10件かつ14日以上が観察基準です。</small>
          </div>
        </div>
      </article>
      {exps.length === 0 && <Empty icon="experiment" title="実験はまだありません" />}
      {exps.map((e) => <ExperimentCard key={e.id} e={e} />)}
      <article>
        <h2>新しい実験</h2>
        {!acc ? (
          <p className="muted">上の選択欄で対象アカウントを1つ選んでください。</p>
        ) : (
          <>
            <p className="muted">対象：{acc.name}</p>
            <Field label="仮説"><input value={form.hypothesis} onChange={(e) => setForm({ ...form, hypothesis: e.target.value })} placeholder="例：画像を付けると公開24時間後の反応率が上がる" /></Field>
            <div className="cols">
              <Field label="変更する1要素"><input value={form.variable} onChange={(e) => setForm({ ...form, variable: e.target.value })} /></Field>
              <Field label="主指標"><select className="input" disabled><option>公開24時間後の反応率</option></select></Field>
              <Field label="群A"><input value={form.armA} onChange={(e) => setForm({ ...form, armA: e.target.value })} /></Field>
              <Field label="群B"><input value={form.armB} onChange={(e) => setForm({ ...form, armB: e.target.value })} /></Field>
              <Field label="期間（日、14以上）"><input type="number" min={14} value={form.days} onChange={(e) => setForm({ ...form, days: Number(e.target.value) })} /></Field>
              <Field label="各群の件数（10以上）"><input type="number" min={10} value={form.minN} onChange={(e) => setForm({ ...form, minN: Number(e.target.value) })} /></Field>
            </div>
            <button className="primary" disabled={!form.hypothesis} onClick={() => run(() => client.api.createExperiment({ accountId: acc.id, hypothesis: form.hypothesis, variable: form.variable, arms: [form.armA, form.armB], days: form.days, minN: form.minN }), "実験を開始しました")}>
              実験を開始
            </button>
          </>
        )}
      </article>
    </div>
  );
}

function ExperimentCard({ e }: { e: Experiment }) {
  const { client, accounts, version, run } = useOrbit();
  const ev = useLoad(() => client.api.evaluateExperiment(e.id), [client, e.id, version]);
  const acc = accounts.find((a) => a.id === e.accountId);
  const fmt = (v: number | null) => (v === null ? "—" : `${(v * 100).toFixed(2)}%`);
  return (
    <article aria-label={`実験：${e.hypothesis}`}>
      <div className="row">
        <div className="row" style={{ gap: 8 }}>
          {acc && <Img id={acc.avatar as AssetId} className="icon40" decorative />}
          <div>
            <b>{e.hypothesis}</b>
            <br />
            <small>{acc?.name}／変更：{e.variable}／{jstDate(e.startAt)}〜{jstDate(e.endAt)}</small>
          </div>
        </div>
        <span className={`chip ${ev.data?.status === "ready" ? "ok" : "flag"}`}>{e.status === "applied" ? "適用済み" : ev.data?.status === "ready" ? "観察基準に到達" : "保留"}</span>
      </div>
      {ev.data && (
        <>
          <table className="data mt">
            <thead><tr><th>群</th><th>件数</th><th>中央値（反応率）</th><th>分布</th></tr></thead>
            <tbody>
              {ev.data.arms.map((a, i) => (
                <tr key={a.arm}>
                  <td>{a.arm}</td>
                  <td>{a.n}</td>
                  <td>{fmt(a.median)}</td>
                  <td>
                    <span className={`dots ${i ? "b" : ""}`} aria-label={`値：${a.values.map((v) => fmt(v)).join("、")}`}>
                      {a.values.map((v, j) => <i key={j} title={fmt(v)} style={{ opacity: 0.35 + Math.min(0.65, v * 8) }} />)}
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {ev.data.reasons.length > 0 && <Notice icon="collecting">保留理由：{ev.data.reasons.join("／")}</Notice>}
          {ev.data.reasons.length === 0 && <Notice icon="goal" kind="info">観察基準（各群10件以上・14日以上）に到達しました。</Notice>}
          <small className="muted">{ev.data.note}</small>
          {e.status !== "applied" && ev.data.status === "ready" && (
            <div className="actions mt">
              {e.config.arms.map((arm) => (
                <button key={arm} className="ghost" onClick={() => run(() => client.api.applyExperiment(e.id, arm), "方針に適用しました（元に戻せます）")}>「{arm}」を方針に適用</button>
              ))}
            </div>
          )}
        </>
      )}
      <RecHistory accountId={e.accountId} />
    </article>
  );
}

function RecHistory({ accountId }: { accountId: string }) {
  const { client, version, run } = useOrbit();
  const d = useLoad(() => client.api.dashboard(accountId, 7), [client, accountId, version]);
  const applied = (d.data?.recommendations ?? []).filter((r) => r.appliedAt && !r.revertedAt && Object.keys(r.beforeJson).length > 0);
  if (!applied.length) return null;
  return (
    <div className="mt">
      {applied.map((r) => (
        <div key={r.id} className="row">
          <small>{r.reason}（変更前：{JSON.stringify(r.beforeJson)} → 変更後：{JSON.stringify(r.afterJson)}）</small>
          <button className="ghost" onClick={() => run(() => client.api.revertRecommendation(r.id), "変更前の方針に戻しました")}>元に戻す</button>
        </div>
      ))}
    </div>
  );
}

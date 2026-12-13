"use client";
/** 分析：期間・アカウント・形式・曜日・時間帯。投稿単位の実績、前期間比、母数、同期時点、CSV。空データと権限不足を分ける。 */
import { useState } from "react";
import { useOrbit, useLoad } from "../state";
import { Img, Empty, Notice } from "../kit";
import { dash, pctText, changeRatio } from "@/domain/analytics";
import { dowLabel, jstMD, jstTime } from "@/domain/time";
import type { AssetId } from "@/domain/assets";
import { ClientError } from "@/client/api";

const BANDS = ["朝（〜11時）", "昼（11〜17時）", "夜（17時〜）"];

export function Analytics() {
  const { client, accounts, selected, version, toast } = useOrbit();
  const [days, setDays] = useState(30);
  const [format, setFormat] = useState<"all" | "image" | "text">("all");
  const [weekday, setWeekday] = useState<number | "">("");
  const [band, setBand] = useState<number | "">("");
  const filter = { accountId: selected ?? undefined, days, format, weekday: weekday === "" ? undefined : weekday, hourBand: band === "" ? undefined : band };
  const res = useLoad(() => client.api.insights(filter), [client, selected, days, format, weekday, band, version]);
  const accById = new Map(accounts.map((a) => [a.id, a]));
  const forbidden = res.error && /権限|insights|forbidden/i.test(res.error);

  async function downloadCsv() {
    try {
      const csv = await client.api.insightsCsv(filter);
      const url = URL.createObjectURL(new Blob(["﻿" + csv], { type: "text/csv" }));
      const a = document.createElement("a");
      a.href = url;
      a.download = `orbit-insights-${days}d.csv`;
      a.click();
      URL.revokeObjectURL(url);
    } catch (e) {
      toast(e instanceof ClientError ? e.message : String(e), "bad");
    }
  }
  const d = res.data;
  const top = d?.posts.filter((p) => p.rate !== null).sort((a, b) => (b.rate ?? 0) - (a.rate ?? 0))[0];
  return (
    <div className="stack">
      <article>
        <div className="row">
          <div className="row" style={{ gap: 8 }}>
            <Img id="analytics" className="icon48" decorative />
            <h2>反応分析</h2>
          </div>
          <button className="ghost" onClick={downloadCsv} disabled={!d?.posts.length}>CSVを書き出す</button>
        </div>
        <div className="cols3 mt">
          <label className="field"><span>期間</span>
            <select className="input" value={days} onChange={(e) => setDays(Number(e.target.value))}>
              {[7, 30, 90].map((n) => <option key={n} value={n}>直近{n}日</option>)}
            </select>
          </label>
          <label className="field"><span>形式</span>
            <select className="input" value={format} onChange={(e) => setFormat(e.target.value as typeof format)}>
              <option value="all">すべて</option><option value="image">画像あり</option><option value="text">テキストのみ</option>
            </select>
          </label>
          <label className="field"><span>曜日</span>
            <select className="input" value={weekday} onChange={(e) => setWeekday(e.target.value === "" ? "" : Number(e.target.value))}>
              <option value="">すべて</option>
              {[0, 1, 2, 3, 4, 5, 6].map((i) => <option key={i} value={i}>{dowLabel(i)}曜</option>)}
            </select>
          </label>
          <label className="field"><span>時間帯</span>
            <select className="input" value={band} onChange={(e) => setBand(e.target.value === "" ? "" : Number(e.target.value))}>
              <option value="">すべて</option>
              {BANDS.map((b, i) => <option key={b} value={i}>{b}</option>)}
            </select>
          </label>
        </div>
      </article>
      {forbidden && <Notice icon="login" kind="bad">指標を読む権限がありません（threads_manage_insights）。連携をやり直してください。データが0件という意味ではありません。</Notice>}
      {res.error && !forbidden && <Notice icon="offline" kind="bad">{res.error}</Notice>}
      {d && (
        <>
          <div className="cols3">
            {[
              ["投稿数（母数）", d.current.n, d.previous.n, "followers"],
              ["閲覧数（投稿合計）", d.current.views, d.previous.views, "analytics"],
              ["反応数", d.current.reactions, d.previous.reactions, "trending"],
            ].map(([label, cur, prev, icon]) => (
              <article key={label as string} className="kpi">
                <div className="row"><small>{label as string}</small><Img id={icon as AssetId} className="icon40" decorative /></div>
                <b>{dash(cur as number | null)}</b>
                <small>前期間 {dash(prev as number | null)}（{pctText(changeRatio(cur as number | null, prev as number | null))}）</small>
              </article>
            ))}
            <article className="kpi">
              <small>反応率（反応数÷閲覧数）</small>
              <b>{d.current.rate === null ? "—" : `${(d.current.rate * 100).toFixed(2)}%`}</b>
              <small>前期間 {d.previous.rate === null ? "—" : `${(d.previous.rate * 100).toFixed(2)}%`}　欠測 {d.current.missing}件</small>
            </article>
          </div>
          <small className="muted">同期時点：{d.syncedAt ? new Date(d.syncedAt).toLocaleString("ja-JP", { timeZone: "Asia/Tokyo" }) : "未同期"}。全体値は各媒体の合算で、重複する人物は除外できません。分母0や欠測は「—」です。</small>
          {top && (
            <Notice icon="trending" kind="info">
              反応率が最も高い投稿：{accById.get(top.accountId)?.name}「{top.text.slice(0, 30)}」 {(top.rate! * 100).toFixed(2)}%（観察値。因果は断定しません）
            </Notice>
          )}
          <article>
            <h2>投稿ごとの実績</h2>
            {d.posts.length === 0 ? (
              <Empty icon="collecting" title="この条件の公開済み投稿はまだありません" />
            ) : (
              <div style={{ overflowX: "auto" }}>
                <table className="data">
                  <thead>
                    <tr><th>投稿</th><th>公開</th><th>形式</th><th>閲覧</th><th>反応</th><th>反応率</th><th>経過</th></tr>
                  </thead>
                  <tbody>
                    {d.posts.slice(0, 100).map((p) => (
                      <tr key={p.postId}>
                        <td style={{ minWidth: 200 }}>
                          <span className="row" style={{ gap: 6, justifyContent: "flex-start" }}>
                            <Img id={(accById.get(p.accountId)?.avatar ?? "logo") as AssetId} className="status-icon" decorative />
                            {p.text.slice(0, 28)}
                          </span>
                        </td>
                        <td className="nowrap">{jstMD(p.publishedAt)} {jstTime(p.publishedAt)}</td>
                        <td>{p.hasImage ? "画像" : "文字"}</td>
                        <td>{dash(p.views)}</td>
                        <td>{dash(p.reactions)}</td>
                        <td>{p.rate === null ? "—" : `${(p.rate * 100).toFixed(2)}%`}</td>
                        <td>{p.ageHours === null ? "—" : `${p.ageHours}h`}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </article>
        </>
      )}
      {res.loading && !d && (
        <div className="empty" role="status"><Img id="collecting" decorative />集計中…</div>
      )}
    </div>
  );
}

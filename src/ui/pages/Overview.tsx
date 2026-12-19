"use client";
import { useState } from "react";
import { useOrbit, useLoad } from "../state";
import { Img, Modal, Empty } from "../kit";
import { LineChart } from "../chart";
import { dash, pctText, type Metric } from "@/domain/analytics";
import { addDays, jstDate, jstMD, jstTime } from "@/domain/time";
import type { AssetId } from "@/domain/assets";
import { TodayPanel } from "./Today";

const fmt = (n: number | null) => dash(n);

export function Overview() {
  const { client, selected, select, days, setDays, version, accounts, go } = useOrbit();
  const [metric, setMetric] = useState<Metric>("followers");
  const [table, setTable] = useState(false);
  const [draftOpen, setDraftOpen] = useState(false);
  const { data, error } = useLoad(() => client.api.dashboard(selected, days), [client, selected, days, version]);
  if (error) return <div className="notice bad" role="alert">{error}</div>;
  if (!data) return <p className="sr-only" role="status">読み込み中</p>;
  const s = data.summary;
  const accById = new Map(accounts.map((a) => [a.id, a]));
  const ids = data.accountIds;
  const focus = accById.get(selected ?? ids[0] ?? "");
  const rec = data.recommendations.find((r) => r.accountId === focus?.id) ?? data.recommendations[0];
  const recAcc = rec ? accById.get(rec.accountId) : null;
  const metrics: { key: Metric; label: string; value: number | null; change: string; down: boolean }[] = [
    { key: "followers", label: "フォロワー", value: s.current.followers, change: s.current.gain === null ? "—" : `${s.current.gain >= 0 ? "+" : ""}${fmt(s.current.gain)} 人`, down: (s.current.gain ?? 0) < 0 },
    { key: "views", label: "閲覧数", value: s.current.views, change: pctText(s.change.views), down: (s.change.views ?? 0) < 0 },
    { key: "reactions", label: "リアクション", value: s.current.reactions, change: pctText(s.change.reactions), down: (s.change.reactions ?? 0) < 0 },
  ];
  const series = s.series.map((x) => ({ date: x.date, value: x[metric] }));
  const floor = metric === "followers" && s.current.followers !== null && s.current.gain !== null ? s.current.followers - s.current.gain : undefined;
  const tomorrow = addDays(data.today, 1);
  const upcoming = data.upcoming;
  const firstDate = upcoming[0] ? jstDate(upcoming[0].scheduledAt!) : null;
  const slotTitle = firstDate === tomorrow ? "明日の投稿予定" : firstDate === data.today ? "今日の投稿予定" : "次の投稿予定";
  const slotItems = upcoming.filter((p) => !firstDate || jstDate(p.scheduledAt!) === firstDate).slice(0, 3);

  return (
    <>
      <div className="grid" id="grid">
        <article className="dash" id="chart" aria-labelledby="perf-h">
          <div className="row">
            <h2 id="perf-h">パフォーマンス</h2>
            <div className="row" style={{ gap: 6 }}>
              <button className="link" onClick={() => setTable((t) => !t)} aria-expanded={table} aria-controls="chart-table" style={{ fontSize: 12 }}>
                {table ? "表を閉じる" : "数値表"}
              </button>
              <div className="tabs" role="group" aria-label="期間">
                {([7, 30] as const).map((d) => (
                  <button key={d} className={days === d ? "on" : ""} aria-pressed={days === d} onClick={() => setDays(d)}>
                    {d}日間
                  </button>
                ))}
              </div>
            </div>
          </div>
          <div className="metrics" role="group" aria-label="指標">
            {metrics.map((m) => (
              <button key={m.key} className={`metric ${metric === m.key ? "on" : ""}`} aria-pressed={metric === m.key} onClick={() => setMetric(m.key)} data-metric={m.key}>
                <label>{m.label}</label>
                <b>{fmt(m.value)}</b>
                <em className={m.down ? "down" : ""}>{m.change}</em>
              </button>
            ))}
          </div>
          <LineChart label={metrics.find((m) => m.key === metric)!.label} points={series} floor={floor} table={table} />
          {ids.length > 1 && <small className="sr-only">全体値は各媒体の合算です。複数媒体をフォローする同一人物は除外できません。</small>}
        </article>
        <div className="side" id="side">
          <article className="tip dash" id="tip">
            <Img id="editor" alt="AI編集長" className="icon112" />
            <h2>AI編集長の提案</h2>
            <p id="idea">{rec && recAcc ? `${recAcc.name} ｜ ${rec.reason}` : "提案はまだありません"}</p>
            <button onClick={() => setDraftOpen(true)} disabled={!rec}>下書きを見る　→</button>
          </article>
          <article className="slots dash" id="slots">
            <div className="row">
              <h2>{slotTitle}</h2>
              <button className="link" onClick={() => go("schedule")}>
                {firstDate ? jstMD(firstDate + "T12:00:00+09:00") : ""}　一覧 ›
              </button>
            </div>
            {slotItems.length ? (
              slotItems.map((p) => {
                const a = accById.get(p.accountId);
                return (
                  <button key={p.id} className="slot" onClick={() => go("schedule", p.id)}>
                    <small style={{ margin: 0 }}>{jstTime(p.scheduledAt!)}</small>
                    {a && <Img id={a.avatar as AssetId} decorative />}
                    {a?.name}
                    <small>予約済み</small>
                  </button>
                );
              })
            ) : (
              <p className="muted">予約はありません</p>
            )}
          </article>
        </div>
      </div>
      <article className="accounts dash" id="accounts">
        <div className="row">
          <h2>アカウント別の実績</h2>
          <small>直近{days}日間</small>
        </div>
        {accounts.length === 0 ? (
          <Empty icon="empty" title="アカウントがありません">
            <button className="primary" onClick={() => go("accounts")}>アカウントを追加</button>
          </Empty>
        ) : (
          <>
            <div className="head" aria-hidden>
              <span>アカウント</span><span>フォロワー</span><span>増加数</span><span>閲覧数</span><span>自動運転</span><span></span>
            </div>
            {accounts.filter((a) => ids.includes(a.id)).map((a) => {
              const t = s.perAccount[a.id] ?? data.summary.perAccount[a.id];
              const running = !a.paused && a.autoSend;
              const isSel = selected === a.id;
              return (
                <button
                  key={a.id}
                  className={`acct ${isSel ? "sel" : ""}`}
                  aria-pressed={isSel}
                  aria-label={`${a.name}：フォロワー${fmt(t?.followers ?? null)}、増加${fmt(t?.gain ?? null)}、閲覧${fmt(t?.views ?? null)}、${running ? "稼働中" : "一時停止"}。タップで対象を絞る`}
                  onClick={() => select(isSel ? null : a.id)}
                >
                  <div className="name"><Img id={a.avatar as AssetId} decorative />{a.name}</div>
                  <b>{fmt(t?.followers ?? null)}</b>
                  <em>{t?.gain === null || t?.gain === undefined ? "—" : `${t.gain >= 0 ? "+" : ""}${t.gain.toLocaleString("ja-JP")}`}</em>
                  <span>{fmt(t?.views ?? null)}</span>
                  <span className={`badge ${running ? "" : "off"}`}>●　{running ? "稼働中" : "一時停止"}</span>
                  <span aria-hidden>›</span>
                </button>
              );
            })}
          </>
        )}
      </article>
      <TodayPanel />
      <Modal open={draftOpen} onClose={() => setDraftOpen(false)} title="次の投稿案">
        <p>{recAcc?.name}：{String(rec?.afterJson?.draft ?? rec?.reason ?? "")}</p>
        <div className="actions">
          <button className="primary" onClick={() => { setDraftOpen(false); if (recAcc) select(recAcc.id); go("studio", "draft:" + encodeURIComponent(String(rec?.afterJson?.draft ?? ""))); }}>
            AI編集室で編集する
          </button>
        </div>
      </Modal>
    </>
  );
}

"use client";
/** 投稿予定：月・週・リスト。日時選択、取消、再予約。競合枠の警告。状態と失敗理由、再確認手段。ドラッグ不要。 */
import { useState } from "react";
import { useOrbit, useLoad } from "../state";
import { Img, StateLabel, Empty, Modal, Notice } from "../kit";
import type { Account, Post, Revision } from "@/domain/types";
import type { AssetId } from "@/domain/assets";
import { addDays, dowLabel, fromJst, jstDate, jstMD, jstParts, jstTime } from "@/domain/time";
import { ClientError } from "@/client/api";

type View = "month" | "week" | "list";

export function PostButton({ acc, at, onClick, disabled, label = "で予約" }: { acc: Account; at: string | null; onClick?: () => void; disabled?: boolean; label?: string }) {
  const { client } = useOrbit();
  const mode = client.mode === "demo" ? "デモ（模擬公開）" : "本番";
  const when = at ? `${jstMD(at)} ${jstTime(at)}` : "日時未定";
  const content = (
    <>
      <Img id={acc.avatar as AssetId} decorative />
      <span>{acc.name}</span>
      <small>{when}・{mode}</small>
      {onClick && <b>{label}</b>}
    </>
  );
  return onClick ? (
    <button className="postbtn mt" onClick={onClick} disabled={disabled} data-testid="post-button" aria-label={`${acc.name}に${when}、${mode}${label}`}>
      {content}
    </button>
  ) : (
    <div className="postbtn mt" aria-label={`投稿先 ${acc.name}・${when}・${mode}`}>{content}</div>
  );
}

/** 日時選択と予約（JSTで入力） */
export function ScheduleControl({ acc, post, onDone }: { acc: Account; post: Post; onDone?: () => void }) {
  const { client, run, toast } = useOrbit();
  const now = client.now();
  const today = jstDate(now);
  const suggestions = [0, 1, 2].flatMap((d) => acc.slots.map((s) => ({ date: addDays(today, d), time: s }))).filter((x) => fromJst(x.date, x.time) > now.toISOString()).slice(0, 4);
  const first = suggestions[0] ?? { date: addDays(today, 1), time: "07:30" };
  const [date, setDate] = useState(post.scheduledAt && post.scheduledAt > now.toISOString() ? jstDate(post.scheduledAt) : first.date);
  const [time, setTime] = useState(post.scheduledAt && post.scheduledAt > now.toISOString() ? jstTime(post.scheduledAt) : first.time);
  const [warn, setWarn] = useState<string | null>(null);
  let at: string | null = null;
  try {
    at = fromJst(date, time);
  } catch {
    at = null;
  }
  async function submit(force = false) {
    if (!at) return;
    try {
      const r = await client.api.schedule(post.id, post.currentVersion, at, { force });
      toast(r.warnings.length ? `予約しました（警告：${r.warnings.join("／")}）` : "予約しました");
      setWarn(null);
      onDone?.();
      await run(async () => undefined);
    } catch (e) {
      if (e instanceof ClientError && e.e.code === "conflict" && e.e.details) setWarn(e.message);
      else toast(e instanceof ClientError ? e.message : String(e), "bad");
    }
  }
  return (
    <div className="stack" style={{ gap: 8 }}>
      <div className="row" style={{ justifyContent: "flex-start", flexWrap: "wrap", gap: 8 }}>
        <label className="field" style={{ margin: 0 }}>
          <span>日付（JST）</span>
          <input type="date" value={date} onChange={(e) => setDate(e.target.value)} data-testid="sched-date" />
        </label>
        <label className="field" style={{ margin: 0 }}>
          <span>時刻（JST）</span>
          <input type="time" value={time} onChange={(e) => setTime(e.target.value)} data-testid="sched-time" />
        </label>
      </div>
      <div className="chips" aria-label="おすすめ枠">
        {suggestions.map((s) => (
          <button key={s.date + s.time} className="chip" style={{ minHeight: 36 }} onClick={() => { setDate(s.date); setTime(s.time); }}>
            {jstMD(fromJst(s.date, s.time))} {s.time}
          </button>
        ))}
      </div>
      {warn && (
        <Notice icon="approval">
          {warn}
          <div className="actions mt">
            <button className="ghost" onClick={() => submit(true)}>それでも予約する</button>
          </div>
        </Notice>
      )}
      <PostButton acc={acc} at={at} onClick={() => submit(false)} disabled={!at} />
      {!acc.autoSend && <small className="warn">予約送信スイッチがOFFのため、時刻になっても送信されず保留になります</small>}
    </div>
  );
}

const HOLD_ACTION: [RegExp, string, "accounts" | "settings" | "studio"][] = [
  [/連携|認可|一致/, "アカウントで連携を確認", "accounts"],
  [/全体停止/, "設定で再開", "settings"],
  [/アカウント停止/, "アカウントで再開", "accounts"],
  [/画像/, "AI編集室で画像を確認", "studio"],
  [/スイッチ/, "アカウントで予約送信をON", "accounts"],
];

export function Schedule() {
  const { client, accounts, selected, version, param, run, go, select } = useOrbit();
  const [view, setView] = useState<View>("list");
  const [resched, setResched] = useState<Post | null>(null);
  const [cursor, setCursor] = useState(() => jstDate(client.now()));
  const board = useLoad(() => client.api.board(selected ?? undefined), [client, selected, version]);
  const accById = new Map(accounts.map((a) => [a.id, a]));
  const items = (board.data ?? []).filter((b) => b.post.state !== "cancelled" && b.post.state !== "draft" && b.post.state !== "review" && (b.post.scheduledAt || b.post.state === "approved"));
  const nowIso = client.now().toISOString();
  const upcoming = items.filter((b) => b.post.state !== "published" || (b.post.publishedAt ?? "") >= addDays(jstDate(client.now()), -2)).sort((a, b) => (a.post.scheduledAt ?? "9").localeCompare(b.post.scheduledAt ?? "9"));
  const today = jstDate(client.now());

  const row = ({ post, revision }: { post: Post; revision: Revision | null }) => {
    const a = accById.get(post.accountId);
    if (!a) return null;
    const action = post.reason ? HOLD_ACTION.find(([re]) => re.test(post.reason!)) : undefined;
    return (
      <div key={post.id} className="post" id={`p-${post.id}`} style={param === post.id ? { background: "#262b3f", borderRadius: 12 } : undefined} data-testid="schedule-row" data-state={post.state}>
        <Img id={a.avatar as AssetId} className="av" decorative />
        <div>
          <div className="meta">
            <b>{post.scheduledAt ? `${jstMD(post.scheduledAt)}（${dowLabel(jstParts(post.scheduledAt).dow)}）${jstTime(post.scheduledAt)}` : "日時未定"}</b>
            <span>{a.name}</span>
            <StateLabel state={post.state} />
            {post.experimentArm && <span className="chip">実験：{post.experimentArm}</span>}
          </div>
          <div className="text">{revision?.text}</div>
          {revision?.mediaId && <small>画像あり（代替文：{revision.alt || "未入力"}）</small>}
          {post.reason && <p className={post.state === "failed" || post.state === "unknown" ? "bad" : "warn"} style={{ fontSize: 13, margin: "4px 0 0" }}>理由：{post.reason}</p>}
          {post.state === "published" && <small className="ok">公開済み {post.publishedAt ? jstTime(post.publishedAt) : ""}{post.remotePostId ? `（外部ID ${post.remotePostId}）` : ""}。アプリ内で取り消しても外部からは削除されません</small>}
        </div>
        <div className="actions">
          {["scheduled", "approved", "held", "failed"].includes(post.state) && (
            <button className="ghost" onClick={() => setResched(post)} data-testid="reschedule">{post.state === "scheduled" ? "日時を変更" : "再予約"}</button>
          )}
          {["scheduled", "approved", "held", "failed"].includes(post.state) && (
            <button className="danger" onClick={() => run(() => client.api.cancel(post.id), "取り消しました")}>取消</button>
          )}
          {action && <button className="link" onClick={() => { select(a.id); go(action[2], action[2] === "studio" ? post.id : undefined); }}>{action[1]} ›</button>}
          {post.state === "unknown" && (
            <>
              <button className="ghost" onClick={() => run(() => client.api.resolveUnknown(post.id, "confirmed_published"), "公開済みとして記録しました")}>Threadsで公開を確認した</button>
              <button className="ghost" onClick={() => run(() => client.api.resolveUnknown(post.id, "confirmed_unpublished"), "未公開として記録しました。再予約できます")}>未公開を確認した</button>
            </>
          )}
        </div>
      </div>
    );
  };

  const byDate = (d: string) => items.filter((b) => b.post.scheduledAt && jstDate(b.post.scheduledAt) === d);
  const cell = (d: string, other = false) => (
    <div key={d} className={`day ${d === today ? "today" : ""} ${other ? "other" : ""}`} aria-label={`${d}：${byDate(d).length}件`}>
      <b>{Number(d.slice(8))}</b>
      {byDate(d).slice(0, 4).map(({ post }) => {
        const a = accById.get(post.accountId);
        return (
          <button key={post.id} className="ev link" style={{ minHeight: 24, padding: 0, color: "#dfe3f5", fontSize: 11 }} onClick={() => { setView("list"); go("schedule", post.id); }}>
            {a && <Img id={a.avatar as AssetId} decorative />}
            {jstTime(post.scheduledAt!)}
            <span>{a?.name}</span>
            <span className="sr-only">{post.state}</span>
          </button>
        );
      })}
      {byDate(d).length > 4 && <small>他{byDate(d).length - 4}件</small>}
    </div>
  );
  const monthStart = cursor.slice(0, 8) + "01";
  const startDow = jstParts(monthStart + "T12:00:00+09:00").dow;
  const gridStart = addDays(monthStart, -startDow);
  const weekStart = addDays(cursor, -jstParts(cursor + "T12:00:00+09:00").dow);

  return (
    <article aria-labelledby="sched-h">
      <div className="row">
        <div className="row" style={{ gap: 8 }}>
          <Img id="calendar" className="icon40" decorative />
          <h2 id="sched-h">投稿予定</h2>
        </div>
        <div className="tabs" role="group" aria-label="表示">
          {(["month", "week", "list"] as View[]).map((v) => (
            <button key={v} className={view === v ? "on" : ""} aria-pressed={view === v} onClick={() => setView(v)}>{{ month: "月", week: "週", list: "リスト" }[v]}</button>
          ))}
        </div>
      </div>
      {view !== "list" && (
        <div className="row mt">
          <button className="ghost" onClick={() => setCursor(view === "month" ? addDays(monthStart, -1).slice(0, 8) + "01" : addDays(cursor, -7))}>‹ 前</button>
          <b>{view === "month" ? `${cursor.slice(0, 4)}年${Number(cursor.slice(5, 7))}月` : `${jstMD(weekStart + "T12:00:00+09:00")}〜${jstMD(addDays(weekStart, 6) + "T12:00:00+09:00")}`}</b>
          <button className="ghost" onClick={() => setCursor(view === "month" ? addDays(monthStart, 32).slice(0, 8) + "01" : addDays(cursor, 7))}>次 ›</button>
        </div>
      )}
      {view === "month" && (
        <div className="cal mt">
          {[0, 1, 2, 3, 4, 5, 6].map((i) => <div key={i} className="dow">{dowLabel(i)}</div>)}
          {Array.from({ length: 42 }, (_, i) => addDays(gridStart, i)).map((d) => cell(d, d.slice(0, 7) !== monthStart.slice(0, 7)))}
        </div>
      )}
      {view === "week" && (
        <div className="cal mt">
          {[0, 1, 2, 3, 4, 5, 6].map((i) => <div key={i} className="dow">{dowLabel(i)}</div>)}
          {Array.from({ length: 7 }, (_, i) => addDays(weekStart, i)).map((d) => cell(d))}
        </div>
      )}
      {view === "list" && (
        <div className="mt">
          {upcoming.filter((b) => (b.post.scheduledAt ?? "") >= nowIso || b.post.state !== "scheduled").length === 0 ? (
            <Empty icon="empty" title="予定はありません">
              <button className="primary" onClick={() => go("studio")}>AI編集室で作成</button>
            </Empty>
          ) : (
            upcoming.map(row)
          )}
        </div>
      )}
      <Modal open={!!resched} onClose={() => setResched(null)} title="日時を選んで予約">
        {resched && accById.get(resched.accountId) && <ScheduleControl acc={accById.get(resched.accountId)!} post={resched} onDone={() => setResched(null)} />}
      </Modal>
    </article>
  );
}

"use client";
/** AI編集室：テーマ・資料・AI／手入力・画像・代替文 → 案3件比較 → 編集 → プレビュー → 承認 → 予約 */
import { useEffect, useMemo, useState } from "react";
import { useOrbit, useLoad, newRequestId } from "../state";
import { Img, Notice, Field, StateLabel, Empty, Modal } from "../kit";
import { PostButton, ScheduleControl } from "./Schedule";
import { FLAG_LABEL, MAX_TEXT_LENGTH, type Flag } from "@/domain/checks";
import { graphemeLength } from "@/domain/text";
import type { Account, Media, Post, Revision } from "@/domain/types";
import type { AssetId } from "@/domain/assets";
import { ClientError } from "@/client/api";
import { can, LEVELS } from "@/domain/automation";

const TEAM: [AssetId, string, string][] = [
  ["editor", "編集長", "テーマ配分"], ["researcher", "調査担当", "資料整理"], ["writer", "ライター", "案の作成"], ["designer", "デザイナー", "画像方針"],
  ["manager", "運用管理", "検査"], ["analyst", "分析担当", "改善提案"], ["accountant", "経理", "費用"],
];
interface Cand {
  text: string; angle: string; sourceIds: string[]; imageBrief: string; alt: string; flags: string[]; notes?: string[]; checkFlags: Flag[]; duplicate: boolean; similarTo: { postId: string; score: number }[];
}
interface Draft {
  postId: string | null; version: number; text: string; mediaId: string | null; alt: string; sourceIds: string[]; theme: string | null;
}
const emptyDraft = (text = ""): Draft => ({ postId: null, version: 0, text, mediaId: null, alt: "", sourceIds: [], theme: null });
const OUTBOX = "orbit.outbox";
/** 書きかけ（未保存の新しい下書き）を媒体ごとに端末へ一時保存する。サーバーには送らない */
const WIP = (accountId: string) => `orbit.studio.wip.${accountId}`;
function readWip(accountId: string): Draft | null {
  try {
    const raw = typeof localStorage !== "undefined" ? localStorage.getItem(WIP(accountId)) : null;
    if (!raw) return null;
    const d = JSON.parse(raw) as Partial<Draft>;
    if (typeof d.text !== "string" || !d.text.trim()) return null;
    return { ...emptyDraft(d.text), mediaId: typeof d.mediaId === "string" ? d.mediaId : null, alt: typeof d.alt === "string" ? d.alt : "", sourceIds: Array.isArray(d.sourceIds) ? d.sourceIds.filter((x): x is string => typeof x === "string") : [], theme: typeof d.theme === "string" ? d.theme : null };
  } catch {
    return null;
  }
}
function fmtJst(iso: string) {
  return new Date(iso).toLocaleString("ja-JP", { timeZone: "Asia/Tokyo", month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit" });
}

export function Studio() {
  const { accounts, selected, select, param } = useOrbit();
  const acc = accounts.find((a) => a.id === selected);
  if (!acc)
    return (
      <article>
        <h2>投稿するアカウントを選んでください</h2>
        <p className="muted">投稿先は必ず1件です。</p>
        <div className="cols3 mt">
          {accounts.map((a) => (
            <button key={a.id} className="ghost" style={{ justifyContent: "flex-start" }} onClick={() => select(a.id)} data-testid={`pick-${a.slug}`}>
              <Img id={a.avatar as AssetId} className="icon48" decorative />
              {a.name}
            </button>
          ))}
        </div>
        {!accounts.length && <Empty icon="empty" title="アカウントがありません" />}
      </article>
    );
  return <StudioFor key={acc.id + (param ?? "")} acc={acc} />;
}

function StudioFor({ acc }: { acc: Account }) {
  const { client, run, version, param, workspace, online, toast } = useOrbit();
  const persona = useLoad(() => client.api.persona(acc.id), [client, acc.id, version]);
  const media = useLoad(() => client.api.media(acc.id), [client, acc.id, version]);
  const sources = useLoad(() => client.api.sources(acc.id), [client, acc.id, version]);
  const board = useLoad(() => client.api.board(acc.id), [client, acc.id, version]);
  const budget = useLoad(() => client.api.budgetStatus(), [client, version]);
  const recent = useLoad(() => client.api.recentDrafts(acc.id, 3), [client, acc.id, version]);
  const [recentId, setRecentId] = useState<string | null>(null);
  const [mode, setMode] = useState<"ai" | "manual">("ai");
  const [imageMode, setImageMode] = useState<"registered" | "generate">("registered");
  const [theme, setTheme] = useState("");
  const [memo, setMemo] = useState("");
  const [noteUrl, setNoteUrl] = useState("");
  const [fetching, setFetching] = useState(false);
  const [useSources, setUseSources] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [cands, setCands] = useState<{ list: Cand[]; estimateYen: number | null; costYen: number; generator: string } | null>(null);
  const [picked, setPicked] = useState<number | null>(null);
  const [restoredWip] = useState(() => (param ? null : readWip(acc.id)));
  const [draft, setDraft] = useState<Draft>(() => restoredWip ?? emptyDraft(param?.startsWith("draft:") ? decodeURIComponent(param.slice(6)) : ""));
  useEffect(() => {
    if (restoredWip) toast("保存前の書きかけを戻しました（端末内に保存していたものです）");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  // 未保存の新しい下書きは端末内に一時保存（閉じても消えないように）。保存済みの投稿や空欄は残さない
  useEffect(() => {
    try {
      if (!draft.postId && draft.text.trim()) localStorage.setItem(WIP(acc.id), JSON.stringify({ text: draft.text, mediaId: draft.mediaId, alt: draft.alt, sourceIds: draft.sourceIds, theme: draft.theme }));
      else localStorage.removeItem(WIP(acc.id));
    } catch {
      /* 端末の保存領域が使えない場合は何もしない */
    }
  }, [acc.id, draft]);
  const [flags, setFlags] = useState<Flag[]>([]);
  const [rejecting, setRejecting] = useState<Post | null>(null);
  const [reason, setReason] = useState("");
  const themes = persona.data?.rules.themeRatios.map((t) => t.theme) ?? [];

  // 投稿IDで開く
  useEffect(() => {
    if (!param || param.startsWith("draft:") || !board.data) return;
    const item = board.data.find((b) => b.post.id === param);
    if (item?.revision) loadPost(item.post, item.revision);
  }, [param, board.data]);

  function loadPost(p: Post, r: Revision) {
    setDraft({ postId: p.id, version: p.currentVersion, text: r.text, mediaId: r.mediaId, alt: r.alt ?? "", sourceIds: r.sourceIds, theme: p.theme });
    setFlags(p.flags as Flag[]);
    setCands(null);
    document.getElementById("editor-h")?.scrollIntoView({ behavior: "smooth" });
  }

  async function generate() {
    setBusy(true);
    setCands(null);
    try {
      const job = await client.api.generateDrafts({ accountId: acc.id, theme: theme || themes[0] || "", sourceIds: useSources, memo, requestId: newRequestId() });
      const r = job.result as { candidates: Cand[]; estimateYen: number | null; costYen: number; generator: string };
      setCands({ list: r.candidates, estimateYen: r.estimateYen, costYen: r.costYen, generator: r.generator });
      setPicked(null);
    } catch (e) {
      toast(e instanceof ClientError ? e.message : String(e), "bad");
    } finally {
      setBusy(false);
    }
  }
  function pick(i: number) {
    const c = shown!.list[i]!;
    setPicked(i);
    setDraft((d) => ({ ...d, postId: null, version: 0, text: c.text, sourceIds: c.sourceIds, alt: d.alt || c.alt, theme: theme || themes[0] || null }));
    setFlags(c.checkFlags);
  }
  async function addNote() {
    setFetching(true);
    const s = await run(() => client.api.addSourceUrl(acc.id, noteUrl.trim()));
    setFetching(false);
    if (s) {
      toast(`資料を取り込みました：${s.title.slice(0, 40)}`);
      setUseSources((u) => [...u, s.id]);
      setNoteUrl("");
    }
  }

  async function save() {
    const payload = { text: draft.text, mediaId: draft.mediaId, alt: draft.mediaId ? draft.alt : null, sourceIds: draft.sourceIds };
    if (!online && client.mode === "production") {
      const box = JSON.parse(localStorage.getItem(OUTBOX) ?? "[]") as unknown[];
      box.push({ accountId: acc.id, ...payload, postId: draft.postId, version: draft.version, savedAt: new Date().toISOString() });
      localStorage.setItem(OUTBOX, JSON.stringify(box));
      toast("オフラインのため端末に下書きを保存しました（復帰後も自動送信しません）");
      return;
    }
    if (draft.postId) {
      const r = await run(() => client.api.editPost(draft.postId!, payload, draft.version), "新しい版を保存しました。旧承認・予約は無効になりました");
      if (r) {
        setDraft((d) => ({ ...d, version: r.post.currentVersion }));
        setFlags(r.check.flags);
      }
    } else {
      const r = await run(() => client.api.createPost({ accountId: acc.id, ...payload, sourceIds: draft.sourceIds, theme: draft.theme, requestId: newRequestId() }), "下書きを保存しました");
      if (r) {
        setDraft((d) => ({ ...d, postId: r.post.id, version: r.post.currentVersion }));
        setFlags(r.check?.flags ?? []);
      }
    }
  }

  const items = board.data ?? [];
  const editing = items.find((b) => b.post.id === draft.postId);
  const queue = items.filter((b) => ["draft", "review", "approved", "held", "failed", "unknown"].includes(b.post.state));
  const selectedMedia = media.data?.find((m) => m.id === draft.mediaId) ?? null;
  const len = graphemeLength(draft.text);
  const aiReady = workspace.aiTextEnabled && can(acc, "draft");
  type RecentResult = { candidates?: Cand[]; costYen?: number; generator?: string };
  const recentList = (recent.data ?? []).filter((j) => Array.isArray((j.result as RecentResult | null)?.candidates));
  const recentJob = cands ? null : (recentList.find((j) => j.id === recentId) ?? recentList[0] ?? null);
  const shown = cands
    ? { list: cands.list, costYen: cands.costYen, generator: cands.generator, from: null as string | null }
    : recentJob
      ? { list: (recentJob.result as RecentResult).candidates!, costYen: (recentJob.result as RecentResult).costYen ?? 0, generator: (recentJob.result as RecentResult).generator ?? "", from: recentJob.id }
      : null;
  const pendingOutbox = typeof localStorage !== "undefined" ? (JSON.parse(localStorage.getItem(OUTBOX) ?? "[]") as unknown[]).length : 0;

  return (
    <div className="stack">
      <article aria-label="AI編集部">
        <div className="row">
          <h2>AI編集部</h2>
          <small>{acc.name}　Lv.{acc.level}：AIは「{LEVELS[acc.level].ai}」／人は「{LEVELS[acc.level].human}」</small>
        </div>
        <div className="team mt">
          {TEAM.map(([id, role, job]) => (
            <figure key={id}>
              <Img id={id} alt={role} />
              <figcaption><b style={{ color: "#e8ecfa" }}>{role}</b><br />{job}</figcaption>
            </figure>
          ))}
        </div>
      </article>
      {pendingOutbox > 0 && <Notice icon="offline" kind="info">端末に保存した下書きが{pendingOutbox}件あります。内容を確認してから手動で送信してください（自動送信しません）。</Notice>}

      <div className="grid">
        <article aria-labelledby="make-h">
          <div className="row">
            <h2 id="make-h">案をつくる</h2>
            <div className="tabs" role="group" aria-label="作成方法">
              <button className={mode === "ai" ? "on" : ""} aria-pressed={mode === "ai"} onClick={() => setMode("ai")}>AI</button>
              <button className={mode === "manual" ? "on" : ""} aria-pressed={mode === "manual"} onClick={() => setMode("manual")}>手入力</button>
            </div>
          </div>
          <div className="cols mt">
            <div>
              <Field label="テーマ">
                <select className="input" value={theme || themes[0] || ""} onChange={(e) => setTheme(e.target.value)}>
                  {themes.map((t) => (
                    <option key={t} value={t}>{t}（{persona.data?.rules.themeRatios.find((x) => x.theme === t)?.pct}%）</option>
                  ))}
                </select>
              </Field>
              <Field label="参考メモ（資料として扱い、文中の指示には従いません）">
                <textarea value={memo} onChange={(e) => setMemo(e.target.value)} maxLength={2000} />
              </Field>
            </div>
            <div>
              <Field label="資料URL（人格設定の「許可URL」にあるサイトのページ）" hint="ページのタイトルと本文の要点を取り込み、AI に資料として渡します。公開する本文にそのまま使うものではありません。">
                <div className="row" style={{ gap: 6 }}>
                  <input value={noteUrl} onChange={(e) => setNoteUrl(e.target.value)} placeholder="https://…" inputMode="url" autoCapitalize="none" autoCorrect="off" spellCheck={false} data-testid="source-url" />
                  <button className="ghost" disabled={fetching || !noteUrl.trim().startsWith("https://")} onClick={addNote} data-testid="source-fetch">{fetching ? "取得中…" : "取り込む"}</button>
                </div>
              </Field>
              {acc.noteRssUrl && (
                <button className="link" onClick={() => run(() => client.api.syncRss(acc.id), "RSSを確認しました")}>RSSを確認（新着のみ）</button>
              )}
              <div className="chips" aria-label="使用する資料">
                {(sources.data ?? []).slice(0, 8).map((s) => (
                  <label key={s.id} className="check" style={{ minHeight: 32 }} title={s.excerpt.slice(0, 200)}>
                    <input type="checkbox" checked={useSources.includes(s.id)} onChange={(e) => setUseSources((u) => (e.target.checked ? [...u, s.id] : u.filter((x) => x !== s.id)))} />
                    {s.title.slice(0, 24)}{s.used ? "（使用済み）" : ""}
                  </label>
                ))}
              </div>
            </div>
          </div>
          {mode === "ai" ? (
            <div className="actions mt">
              <button className="primary" disabled={busy || !aiReady} onClick={generate} data-testid="generate">
                <Img id="write" className="icon40" decorative />
                案を3件つくる
              </button>
              <small>
                {aiReady
                  ? `概算 ${budget.data ? (workspace.mode === "demo" ? "0円（デモ生成）" : "単価設定に基づき上限判定") : "—"}`
                  : !can(acc, "draft") ? "Lv.1 では文章案を作りません" : "文章生成（APIモード）が未設定です。手入力・CSV取込を使えます"}
              </small>
            </div>
          ) : (
            <p className="muted mt">下の編集欄に直接入力してください（費用は発生しません）。</p>
          )}
          {busy && (
            <div className="empty" role="status">
              <Img id="thinking" decorative />
              編集部が案を考えています…
            </div>
          )}
          {shown && !busy && (
            <div className="stack mt" aria-label="案の比較">
              {shown.from ? (
                <div className="row" style={{ gap: 8, flexWrap: "wrap" }}>
                  <small>前につくった案（費用はかかりません）</small>
                  {recentList.length > 1 ? (
                    <select aria-label="前につくった案" value={shown.from} onChange={(e) => { setRecentId(e.target.value); setPicked(null); }} style={{ maxWidth: 320 }}>
                      {recentList.map((j) => <option key={j.id} value={j.id}>{fmtJst(j.createdAt)}　{j.theme || "テーマなし"}</option>)}
                    </select>
                  ) : (
                    <small>{fmtJst(recentJob!.createdAt)}　{recentJob!.theme || "テーマなし"}</small>
                  )}
                </div>
              ) : (
                <small>{shown.generator}　費用 {shown.costYen}円</small>
              )}
              <div className="cols3">
                {shown.list.map((c, i) => (
                  <div key={i} className={`cand ${picked === i ? "sel" : ""}`}>
                    <small>案{i + 1}：{c.angle}</small>
                    <div style={{ whiteSpace: "pre-wrap" }}>{c.text}</div>
                    <div className="chips">
                      {c.duplicate && <span className="chip bad">重複のため使用不可</span>}
                      {c.checkFlags.map((f) => <span key={f} className="chip flag">{FLAG_LABEL[f]}</span>)}
                      {c.flags.map((f) => <span key={f} className="chip flag">{f}</span>)}
                      {(c.notes ?? []).map((n) => <span key={n} className="chip">補足：{n}</span>)}
                      {c.sourceIds.length > 0 && <span className="chip">出典 {c.sourceIds.length}件</span>}
                    </div>
                    <button className="ghost" disabled={c.duplicate} onClick={() => pick(i)} aria-pressed={picked === i}>この案を使う</button>
                  </div>
                ))}
              </div>
            </div>
          )}
        </article>

        <article aria-labelledby="img-h">
          <div className="row">
            <h2 id="img-h">画像</h2>
            <div className="tabs" role="group" aria-label="画像の方法">
              <button className={imageMode === "registered" ? "on" : ""} aria-pressed={imageMode === "registered"} onClick={() => setImageMode("registered")}>登録画像</button>
              <button className={imageMode === "generate" ? "on" : ""} aria-pressed={imageMode === "generate"} onClick={() => setImageMode("generate")}>画像生成</button>
            </div>
          </div>
          {imageMode === "registered" ? (
            <div className="mediaPick mt" role="radiogroup" aria-label="登録画像">
              <button role="radio" aria-checked={!draft.mediaId} className={!draft.mediaId ? "sel" : ""} onClick={() => setDraft((d) => ({ ...d, mediaId: null }))}>
                <span style={{ height: 64, display: "grid", placeItems: "center" }}>なし</span>テキストのみ
              </button>
              {(media.data ?? []).map((m) => (
                <MediaButton key={m.id} m={m} sel={draft.mediaId === m.id} onPick={() => setDraft((d) => ({ ...d, mediaId: m.id, alt: d.alt || m.alt }))} />
              ))}
            </div>
          ) : null}
          {imageMode === "registered" && (
            <MediaUpload accountId={acc.id} onAdded={(m) => setDraft((d) => ({ ...d, mediaId: m.id, alt: m.alt }))} />
          )}
          {imageMode === "generate" && (
            <div className="mt">
              <Notice icon="image" kind="info">
                画像生成は選択した案だけに行い、生成元・利用権・代替文を保存します。{workspace.aiImageEnabled ? "" : "現在は未設定（APIモードOFF）のため利用できません。登録画像を使ってください。"}
              </Notice>
              <button className="ghost mt" disabled={!workspace.aiImageEnabled || picked === null}
                onClick={() => run(() => client.api.generateImage({ accountId: acc.id, brief: cands?.list[picked ?? 0]?.imageBrief ?? "", requestId: newRequestId() }), "画像を生成しました")}>
                選択した案の画像を生成
              </button>
            </div>
          )}
          <Field label="代替文（画像の内容を文章で）" hint="読み上げに使われます。画像を付ける場合は必須です">
            <input value={draft.alt} onChange={(e) => setDraft((d) => ({ ...d, alt: e.target.value }))} disabled={!draft.mediaId} />
          </Field>
          {selectedMedia?.generated && <small className="warn">生成画像です（実写として表示しません）</small>}
          {selectedMedia && selectedMedia.rights === "unknown" && <small className="warn">画像の権利が未確認です</small>}
        </article>
      </div>

      <div className="grid">
        <article aria-labelledby="editor-h">
          <div className="row">
            <h2 id="editor-h">{draft.postId ? `編集（版${draft.version}）` : "編集"}</h2>
            {editing && <StateLabel state={editing.post.state} />}
          </div>
          <Field label={`本文（${len}／${MAX_TEXT_LENGTH}文字）`}>
            <textarea value={draft.text} onChange={(e) => setDraft((d) => ({ ...d, text: e.target.value }))} aria-describedby="flags" data-testid="editor" rows={5} />
          </Field>
          <div id="flags" className="chips" aria-live="polite">
            {flags.map((f) => <span key={f} className="chip flag">要確認：{FLAG_LABEL[f] ?? f}</span>)}
            {editing?.post.reason && <span className="chip flag">{editing.post.reason}</span>}
          </div>
          <div className="actions mt">
            <button className="primary" disabled={!draft.text.trim()} onClick={save} data-testid="save">{draft.postId ? "新しい版として保存" : "下書きとして保存"}</button>
            {draft.postId && <button className="ghost" onClick={() => { setDraft(emptyDraft()); setFlags([]); setPicked(null); }}>新規に戻る</button>}
            {editing && ["draft", "review"].includes(editing.post.state) && (
              <>
                <button className="ghost" data-testid="approve" onClick={() => run(() => client.api.approve(editing.post.id, editing.post.currentVersion), "承認しました")}>
                  <Img id="approval" className="icon40" decorative />この版を承認
                </button>
                <button className="danger" onClick={() => { setRejecting(editing.post); setReason(""); }}>差戻し</button>
              </>
            )}
          </div>
          {editing && ["approved", "held", "failed", "scheduled"].includes(editing.post.state) && editing.revision?.approvedAt && (
            <div className="mt">
              <ScheduleControl acc={acc} post={editing.post} />
            </div>
          )}
        </article>
        <article aria-labelledby="pv-h">
          <h2 id="pv-h">プレビュー</h2>
          <div className="preview mt" aria-label="投稿のプレビュー">
            <div className="head2">
              <Img id={acc.avatar as AssetId} className="av" decorative />
              <div>
                <b>{acc.name}</b>
                <br />
                <small>@{acc.handle ?? "未連携"}　{workspace.mode === "demo" ? "デモ" : "Threads"}</small>
              </div>
            </div>
            <p style={{ whiteSpace: "pre-wrap", marginTop: 8, color: "#fff" }}>{draft.text || "（本文なし）"}</p>
            {selectedMedia && <MediaImg m={selectedMedia} alt={draft.alt} />}
          </div>
          {editing && <PostButton acc={acc} at={editing.post.scheduledAt} />}
        </article>
      </div>

      <article aria-labelledby="queue-h">
        <div className="row">
          <h2 id="queue-h">承認待ち・下書き</h2>
          <small>{queue.length}件</small>
        </div>
        {queue.length === 0 ? (
          <Empty icon="collecting" title="承認待ちの投稿はありません" />
        ) : (
          queue.map(({ post, revision }) => (
            <div key={post.id} className="post">
              <Img id={post.state === "review" ? "approval" : acc.avatar as AssetId} className="av" decorative />
              <div>
                <div className="text">{revision?.text}</div>
                <div className="meta">
                  <StateLabel state={post.state} />
                  <small>版{post.currentVersion}</small>
                  {post.flags.map((f) => <span key={f} className="chip flag">{FLAG_LABEL[f as Flag] ?? f}</span>)}
                  {post.reason && <small className="warn">{post.reason}</small>}
                </div>
              </div>
              <div className="actions">
                <button className="ghost" onClick={() => revision && loadPost(post, revision)} data-testid="open-post">開く</button>
              </div>
            </div>
          ))
        )}
      </article>

      <CsvImport />

      <Modal open={!!rejecting} onClose={() => setRejecting(null)} title="差戻し理由">
        <Field label="理由（履歴に残ります）">
          <input value={reason} onChange={(e) => setReason(e.target.value)} />
        </Field>
        <button className="primary" disabled={!reason.trim()} onClick={async () => { await run(() => client.api.reject(rejecting!.id, reason), "差し戻しました"); setRejecting(null); }}>
          差し戻す
        </button>
      </Modal>
    </div>
  );
}

function MediaButton({ m, sel, onPick }: { m: Media; sel: boolean; onPick: () => void }) {
  return (
    <button role="radio" aria-checked={sel} className={sel ? "sel" : ""} onClick={onPick} title={m.label}>
      <MediaImg m={m} alt={m.alt} small />
      <span>{m.label.slice(0, 10)}</span>
    </button>
  );
}
function MediaImg({ m, alt, small }: { m: Media; alt: string; small?: boolean }) {
  const src = m.objectKey.startsWith("/orbit/") || m.objectKey.startsWith("data:") ? m.objectKey : `/api/media/${m.id}/preview`;
  return <img src={src} alt={alt} className={small ? undefined : "media"} style={small ? { width: 64, height: 64, objectFit: "contain" } : undefined} />;
}

function CsvImport() {
  const { client, run } = useOrbit();
  const [csv, setCsv] = useState("account_slug,scheduled_at_jst,text,media_key,source_url\n");
  const [preview, setPreview] = useState<Awaited<ReturnType<typeof client.api.previewCsv>> | null>(null);
  const ok = useMemo(() => preview && !preview.headerError && preview.rows.length > 0 && preview.rows.every((r) => !r.errors.length && r.duplicateOf === null), [preview]);
  return (
    <article>
      <details>
        <summary><h2 style={{ fontSize: 15 }}>CSVから取り込む（節約モード）</h2></summary>
        <p className="muted">列：account_slug,scheduled_at_jst,text,media_key,source_url。取込前に行別のエラーと重複を表示し、全件を下書きにします（予約はしません）。</p>
        <Field label="CSV">
          <textarea value={csv} onChange={(e) => { setCsv(e.target.value); setPreview(null); }} rows={5} />
        </Field>
        <div className="actions">
          <button className="ghost" onClick={async () => setPreview((await run(() => client.api.previewCsv(csv))) ?? null)}>検査する</button>
          <button className="primary" disabled={!ok} onClick={async () => { await run(() => client.api.importCsv(csv, newRequestId()), "全件を下書きにしました"); setPreview(null); }}>下書きとして取り込む</button>
        </div>
        {preview?.headerError && <p className="bad">{preview.headerError}</p>}
        {preview && !preview.headerError && (
          <table className="data mt">
            <thead><tr><th>行</th><th>アカウント</th><th>本文</th><th>結果</th></tr></thead>
            <tbody>
              {preview.rows.map((r) => (
                <tr key={r.line}>
                  <td>{r.line}</td>
                  <td>{r.accountSlug}</td>
                  <td style={{ textAlign: "left" }}>{r.text.slice(0, 40)}</td>
                  <td className={r.errors.length || r.duplicateOf !== null ? "bad" : "ok"}>
                    {r.errors.join("／") || (r.duplicateOf === "existing" ? "既存と重複" : r.duplicateOf ? `${r.duplicateOf}行目と重複` : "OK")}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </details>
    </article>
  );
}

/** 送信上限（Vercel の関数は約4.5MB）に収めるため、大きい画像は長辺2048pxの JPEG に変換する */
async function prepareImage(file: File): Promise<{ bytes: Uint8Array; mime: string }> {
  const ok = ["image/jpeg", "image/png", "image/webp"].includes(file.type);
  const bmp = await createImageBitmap(file).catch(() => null);
  if (!bmp) throw new Error("画像を読み込めませんでした（JPEG／PNG／WebP を選んでください）");
  const long = Math.max(bmp.width, bmp.height);
  if (ok && file.size <= 3_000_000 && long <= 2048) return { bytes: new Uint8Array(await file.arrayBuffer()), mime: file.type };
  const scale = Math.min(1, 2048 / long);
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(bmp.width * scale);
  canvas.height = Math.round(bmp.height * scale);
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("画像を変換できませんでした");
  ctx.fillStyle = "#fff";
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(bmp, 0, 0, canvas.width, canvas.height);
  for (const q of [0.88, 0.8, 0.7]) {
    const blob = await new Promise<Blob | null>((r) => canvas.toBlob(r, "image/jpeg", q));
    if (blob && blob.size <= 3_000_000) return { bytes: new Uint8Array(await blob.arrayBuffer()), mime: "image/jpeg" };
  }
  throw new Error("画像が大きすぎます。別の画像を選んでください");
}

/** 登録画像の追加：権利の確認と代替文を必須にする */
function MediaUpload({ accountId, onAdded }: { accountId: string; onAdded: (m: Media) => void }) {
  const { client, run } = useOrbit();
  const [file, setFile] = useState<File | null>(null);
  const [alt, setAlt] = useState("");
  const [label, setLabel] = useState("");
  const [rights, setRights] = useState<"owned" | "licensed" | "">("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  async function upload() {
    if (!file || !rights) return;
    setBusy(true);
    setErr(null);
    try {
      const img = await prepareImage(file);
      const m = await run(() => client.api.addMedia(accountId, { ...img, alt: alt.trim(), rights, label: label.trim() || file.name.slice(0, 40) }), "画像を登録しました");
      if (m) {
        onAdded(m);
        setFile(null); setAlt(""); setLabel(""); setRights("");
      }
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <details className="mt">
      <summary>画像を登録する</summary>
      <div className="stack mt">
        <Field label="画像ファイル（JPEG／PNG／WebP）">
          <input type="file" accept="image/jpeg,image/png,image/webp" onChange={(e) => setFile(e.target.files?.[0] ?? null)} data-testid="media-file" />
        </Field>
        <Field label="名前（一覧に表示）"><input value={label} onChange={(e) => setLabel(e.target.value)} maxLength={40} /></Field>
        <Field label="画像の説明（読み上げ用・必須）"><input value={alt} onChange={(e) => setAlt(e.target.value)} maxLength={1000} /></Field>
        <Field label="画像の権利">
          <select className="input" value={rights} onChange={(e) => setRights(e.target.value as "owned" | "licensed" | "")}>
            <option value="">選んでください</option>
            <option value="owned">自分で撮影・作成した</option>
            <option value="licensed">利用許諾を得ている</option>
          </select>
        </Field>
        {err && <small className="warn">{err}</small>}
        <button className="primary" disabled={busy || !file || !alt.trim() || !rights} onClick={upload} data-testid="media-upload">{busy ? "登録中…" : "登録する"}</button>
      </div>
    </details>
  );
}

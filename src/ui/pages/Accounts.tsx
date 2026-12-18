"use client";
/** アカウント：読者・文体・語尾・禁止語・画風・素材・CTA・テーマ比率・曜日と時間・上限・レベル。試し書き後に版を保存。 */
import { useEffect, useState } from "react";
import { useOrbit, useLoad } from "../state";
import { Img, Field, Modal, Notice, RunState, Empty, NumberInput, ListInput } from "../kit";
import type { Account, Level, PersonaRules } from "@/domain/types";
import { ASSET_IDS, type AssetId } from "@/domain/assets";
import { validateRatios } from "@/domain/persona";
import { LEVELS } from "@/domain/automation";
import { dowLabel } from "@/domain/time";
import { DEMO_SPECS } from "@/demo/seed";
import { defaultRules } from "@/core/service";
import { ClientError } from "@/client/api";

const AVATARS: AssetId[] = ["marmot", "robot", "room", "japan", "trivia", "launch"];
const CONN: Record<Account["connectionState"], string> = { unconnected: "未連携", pending: "確認待ち", connected: "連携済み", expired: "認可切れ", revoked: "解除済み" };

export function Accounts() {
  const { accounts, selected, select } = useOrbit();
  const [adding, setAdding] = useState(false);
  const acc = accounts.find((a) => a.id === selected) ?? null;
  const [connectFail, setConnectFail] = useState<string | null>(null);
  // Threads 認可から戻って失敗していた場合、理由を表示してアドレス欄から消す
  useEffect(() => {
    const q = new URLSearchParams(window.location.search);
    const code = q.get("connectError");
    if (!code) return;
    setConnectFail(connectErrorMessage(code, q.get("connectDetail")));
    window.history.replaceState(null, "", window.location.pathname + window.location.hash);
  }, []);
  return (
    <div className="stack">
      {connectFail && (
        <Notice icon="quota" kind="bad">
          <b>Threads との連携に失敗しました</b>
          <p style={{ margin: "4px 0" }}>{connectFail}</p>
        </Notice>
      )}
      <article>
        <div className="row">
          <h2>運用中のメディア</h2>
          <button className="ghost" onClick={() => setAdding(true)} data-testid="add-account">
            <Img id="register" className="icon40" decorative />アカウントを追加
          </button>
        </div>
        {accounts.length === 0 && <Empty icon="empty" title="まだアカウントがありません" />}
        <div className="cols3 mt">
          {accounts.map((a) => (
            <button key={a.id} className={`card ${a.id === selected ? "sel" : ""}`} style={{ display: "grid", gap: 6, justifyItems: "start", textAlign: "left", borderColor: a.id === selected ? "var(--sel)" : undefined }} onClick={() => select(a.id)} aria-pressed={a.id === selected} data-testid={`acc-${a.slug}`}>
              <div className="row" style={{ gap: 10 }}>
                <Img id={a.avatar as AssetId} className="icon48" decorative />
                <div>
                  <b style={{ color: "#fff" }}>{a.name}</b>
                  <br />
                  <small>{a.handle ? `@${a.handle}` : "Threads未連携"}・{CONN[a.connectionState]}</small>
                </div>
              </div>
              <div className="row" style={{ gap: 8 }}>
                <RunState running={!a.paused && a.autoSend} />
                <small>Lv.{a.level}</small>
              </div>
            </button>
          ))}
        </div>
      </article>
      {acc ? <AccountEditor key={acc.id + acc.version} acc={acc} /> : accounts.length > 0 && <p className="muted">編集するアカウントを選んでください。</p>}
      <AddAccount open={adding} onClose={() => setAdding(false)} />
    </div>
  );
}

function AddAccount({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { client, run, select } = useOrbit();
  const [tpl, setTpl] = useState<number>(-1);
  const [name, setName] = useState("");
  const [slug, setSlug] = useState("");
  const [avatar, setAvatar] = useState<AssetId>("launch");
  useEffect(() => {
    const s = DEMO_SPECS[tpl];
    if (s) {
      setName(s.name + "（複製）");
      setSlug(s.slug + "-2");
      setAvatar(s.avatar as AssetId);
    }
  }, [tpl]);
  const slugOk = /^[a-z0-9-]{2,32}$/.test(slug);
  const [createErr, setCreateErr] = useState<string | null>(null);
  async function create() {
    setCreateErr(null);
    const s = DEMO_SPECS[tpl];
    const rules: PersonaRules | undefined = s ? { ...defaultRules(), ...s.rules, assetIds: [s.avatar] } : undefined;
    const a = await run(() => client.api.createAccount({ name, slug, avatar, rules }).catch((e: unknown) => {
      setCreateErr(e instanceof ClientError ? e.message : String(e)); // モーダルの中にも理由を出す
      throw e;
    }), "未接続・停止の状態で作成しました");
    if (a) {
      select(a.id);
      onClose();
    }
  }
  return (
    <Modal open={open} onClose={onClose} title="アカウントを追加">
      <p className="muted">作成直後は未接続・一時停止です。SNSアカウントの開設と連携は本人が行います。</p>
      <Field label="初期テンプレート">
        <select className="input" value={tpl} onChange={(e) => setTpl(Number(e.target.value))}>
          <option value={-1}>空の設定</option>
          {DEMO_SPECS.map((s, i) => <option key={s.slug} value={i}>{s.name}（デモの設定を複製）</option>)}
        </select>
      </Field>
      <Field label="表示名"><input value={name} onChange={(e) => setName(e.target.value)} /></Field>
      <Field label="識別子（英小文字・数字・ハイフン）"><input value={slug} onChange={(e) => setSlug(e.target.value.toLowerCase().replace(/[^a-z0-9-]/g, ""))} autoCapitalize="none" autoCorrect="off" spellCheck={false} /></Field>
      {slug.length > 0 && !slugOk && <small className="warn">識別子は英小文字・数字・ハイフンで2〜32文字にしてください</small>}
      <div className="mediaPick" role="radiogroup" aria-label="アイコン">
        {AVATARS.map((id) => (
          <button key={id} role="radio" aria-checked={avatar === id} className={avatar === id ? "sel" : ""} onClick={() => setAvatar(id)}>
            <Img id={id} decorative />
          </button>
        ))}
      </div>
      {createErr && <small className="warn" role="alert">{createErr}</small>}
      <button className="primary mt" disabled={!name || !slugOk} onClick={create}>作成</button>
    </Modal>
  );
}

function AccountEditor({ acc }: { acc: Account }) {
  const { client, run, version, workspace, toast } = useOrbit();
  const persona = useLoad(() => client.api.persona(acc.id), [client, acc.id, version]);
  const history = useLoad(() => client.api.personaHistory(acc.id), [client, acc.id, version]);
  const [rules, setRules] = useState<PersonaRules | null>(null);
  const [trial, setTrial] = useState<string | null>(null);
  const [grantOpen, setGrantOpen] = useState<Level | null>(null);
  const [profile, setProfile] = useState<{ remoteId: string; username: string; scopes: string[] } | null>(null);
  const [ops, setOps] = useState({ slots: acc.slots.join(","), dailyCap: acc.dailyCap, minIntervalMin: acc.minIntervalMin, weekdays: acc.weekdays, monthlyCapYen: acc.monthlyCapYen, noteRssUrl: acc.noteRssUrl ?? "" });
  // 編集中の入力は、保存済みの版が変わったとき（別の版を保存・別端末で更新）だけ読み直す。
  // 他の操作による再読み込みで入力を消さない。
  const personaKey = persona.data ? `${persona.data.id}:${persona.data.version}` : null;
  useEffect(() => {
    if (persona.data) setRules(structuredClone(persona.data.rules));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [personaKey]);
  if (!rules || !persona.data) return <p className="sr-only" role="status">読み込み中</p>;
  const ratio = validateRatios(rules.themeRatios);
  const set = <K extends keyof PersonaRules>(k: K, v: PersonaRules[K]) => {
    setRules({ ...rules, [k]: v });
    setTrial(null);
  };
  const list = (s: string) => s.split(/[,、\n]/).map((x) => x.trim()).filter(Boolean);
  const update = (patch: Parameters<typeof client.api.updateAccount>[1], msg: string) => run(() => client.api.updateAccount(acc.id, patch, acc.version), msg);

  async function connect() {
    try {
      const { url } = await client.api.beginConnect(acc.id);
      if (client.mode === "demo") {
        const u = new URL(url, location.origin);
        const p = await client.api.completeConnect(u.searchParams.get("code") ?? "", u.searchParams.get("state") ?? "");
        setProfile(p);
      } else location.href = url;
    } catch (e) {
      toast(e instanceof ClientError ? e.message : String(e), "bad");
    }
  }

  return (
    <div className="stack">
      <article aria-labelledby="persona-h">
        <div className="row">
          <div className="row" style={{ gap: 10 }}>
            <Img id="persona" className="icon64" decorative />
            <div>
              <h2 id="persona-h">{acc.name}の人格設定</h2>
              <small>現在の版：{persona.data.version}</small>
            </div>
          </div>
          <RunState running={!acc.paused && acc.autoSend} />
        </div>
        <div className="cols mt">
          <div>
            <Field label="読者"><input value={rules.audience} onChange={(e) => set("audience", e.target.value)} /></Field>
            <Field label="文体"><input value={rules.tone} onChange={(e) => set("tone", e.target.value)} /></Field>
            <Field label="語尾"><input value={rules.endings} onChange={(e) => set("endings", e.target.value)} /></Field>
            <Field label="禁止語（読点・カンマ区切り）"><ListInput value={rules.bannedWords} onChange={(v) => set("bannedWords", v)} /></Field>
            <Field label="避ける表現"><input value={rules.avoid} onChange={(e) => set("avoid", e.target.value)} /></Field>
          </div>
          <div>
            <Field label="画風"><input value={rules.imageStyle} onChange={(e) => set("imageStyle", e.target.value)} /></Field>
            <Field label="CTA（任意）"><input value={rules.cta} onChange={(e) => set("cta", e.target.value)} /></Field>
            <Field label="許可URL（https、1行に1つ）" hint="投稿に載せてよいリンク先と、資料URLを取り込めるサイトです"><ListInput multiline joiner={"\n"} value={rules.allowedUrls} onChange={(v) => set("allowedUrls", v)} placeholder="https://…" /></Field>
            <Field label="素材（付属素材ID）">
              <select className="input" value="" onChange={(e) => e.target.value && set("assetIds", [...new Set([...rules.assetIds, e.target.value])])}>
                <option value="">追加する素材を選ぶ</option>
                {ASSET_IDS.map((id) => <option key={id} value={id}>{id}</option>)}
              </select>
            </Field>
            <div className="chips">
              {rules.assetIds.map((id) => (
                <button key={id} className="chip" style={{ minHeight: 36 }} onClick={() => set("assetIds", rules.assetIds.filter((x) => x !== id))} aria-label={`${id}を外す`}>
                  <Img id={id as AssetId} className="status-icon" decorative />{id} ×
                </button>
              ))}
            </div>
            <label className="check"><input type="checkbox" checked={rules.needsSource} onChange={(e) => set("needsSource", e.target.checked)} />出典を必須にする</label>
          </div>
        </div>
        <h3 className="mt">テーマ比率</h3>
        <table className="data">
          <thead><tr><th>テーマ</th><th>比率（％）</th><th></th></tr></thead>
          <tbody>
            {rules.themeRatios.map((t, i) => (
              <tr key={i}>
                <td><input aria-label={`テーマ${i + 1}`} value={t.theme} onChange={(e) => set("themeRatios", rules.themeRatios.map((x, j) => (j === i ? { ...x, theme: e.target.value } : x)))} /></td>
                <td><NumberInput aria-label={`テーマ${i + 1}の比率`} min={0} max={100} value={t.pct} onChange={(n) => set("themeRatios", rules.themeRatios.map((x, j) => (j === i ? { ...x, pct: n } : x)))} style={{ maxWidth: 110 }} /></td>
                <td><button className="danger" disabled={rules.themeRatios.length < 2} onClick={() => set("themeRatios", rules.themeRatios.filter((_, j) => j !== i))}>削除</button></td>
              </tr>
            ))}
          </tbody>
        </table>
        <div className="row mt">
          <button className="ghost" onClick={() => set("themeRatios", [...rules.themeRatios, { theme: "", pct: 0 }])}>テーマを追加</button>
          <b className={ratio.ok ? "ok" : "bad"} role="status">合計 {ratio.total}％ {ratio.ok ? "（OK）" : `— ${ratio.message}`}</b>
        </div>
        <div className="actions mt">
          <button className="ghost" disabled={!ratio.ok} onClick={async () => {
            // 試し書きは確認だけ。画面の再読み込みはしない（入力が保存済みの内容に戻るため）
            try {
              setTrial(await client.api.trialWrite(acc.id, rules));
            } catch (e) {
              toast(e instanceof ClientError ? e.message : String(e), "bad");
            }
          }}>試し書き</button>
          <button className="primary" disabled={!ratio.ok || trial === null} onClick={() => run(() => client.api.savePersona(acc.id, rules, trial, acc.personaVersion), "新しい版として保存しました")} data-testid="save-persona">
            版を保存
          </button>
          {trial === null && <small>保存の前に試し書きで確認してください</small>}
        </div>
        {trial && <p className="preview mt">{trial}</p>}
        <details className="mt">
          <summary>版の履歴（{history.data?.length ?? 0}）</summary>
          <ul>
            {(history.data ?? []).map((p) => <li key={p.id}><small>版{p.version}　{new Date(p.createdAt).toLocaleString("ja-JP", { timeZone: "Asia/Tokyo" })}　テーマ {p.rules.themeRatios.map((t) => `${t.theme}${t.pct}%`).join("・")}</small></li>)}
          </ul>
        </details>
      </article>

      <div className="grid">
        <article aria-labelledby="ops-h">
          <h2 id="ops-h">運用ルール</h2>
          <fieldset style={{ border: 0, padding: 0, margin: "10px 0" }}>
            <legend><small>投稿する曜日</small></legend>
            <div className="chips">
              {[0, 1, 2, 3, 4, 5, 6].map((d) => (
                <label key={d} className="check" style={{ minHeight: 36 }}>
                  <input type="checkbox" checked={ops.weekdays.includes(d)} onChange={(e) => setOps({ ...ops, weekdays: e.target.checked ? [...ops.weekdays, d].sort() : ops.weekdays.filter((x) => x !== d) })} />
                  {dowLabel(d)}
                </label>
              ))}
            </div>
          </fieldset>
          <div className="cols">
            <Field label="時間枠（JST、カンマ区切り）"><input value={ops.slots} onChange={(e) => setOps({ ...ops, slots: e.target.value })} /></Field>
            <Field label="1日の上限（件）"><NumberInput min={1} max={20} value={ops.dailyCap} onChange={(n) => setOps({ ...ops, dailyCap: n })} /></Field>
            <Field label="投稿間隔（分）"><NumberInput min={0} value={ops.minIntervalMin} onChange={(n) => setOps({ ...ops, minIntervalMin: n })} /></Field>
            <Field label="この媒体の月予算（円、0は全体予算のみ）"><NumberInput min={0} value={ops.monthlyCapYen} onChange={(n) => setOps({ ...ops, monthlyCapYen: n })} /></Field>
            <Field label="note RSS（任意、note.comのみ）"><input value={ops.noteRssUrl} onChange={(e) => setOps({ ...ops, noteRssUrl: e.target.value })} placeholder="https://note.com/…/rss" /></Field>
          </div>
          <button className="primary" onClick={() => update({ slots: list(ops.slots), dailyCap: ops.dailyCap, minIntervalMin: ops.minIntervalMin, weekdays: ops.weekdays, monthlyCapYen: ops.monthlyCapYen, noteRssUrl: ops.noteRssUrl || null }, "運用ルールを保存しました")}>運用ルールを保存</button>
        </article>
        <article aria-labelledby="auto-h">
          <h2 id="auto-h">自動化と連携</h2>
          <div className="stack mt" style={{ gap: 6 }} role="radiogroup" aria-label="自動化レベル">
            {([1, 2, 3, 4] as Level[]).map((lv) => (
              <label key={lv} className="check">
                <input type="radio" name={`lv-${acc.id}`} checked={acc.level === lv} onChange={() => (lv >= 3 ? setGrantOpen(lv) : update({ level: lv }, `Lv.${lv}に変更しました`))} />
                <span><b>Lv.{lv}</b>　AI：{LEVELS[lv].ai}／人：{LEVELS[lv].human}</span>
              </label>
            ))}
          </div>
          {acc.lv3Grant && <small>許可範囲：テーマ {acc.lv3Grant.themes.join("・")}／日次{acc.lv3Grant.dailyCap}件／予算{acc.lv3Grant.budgetYen}円／{acc.lv3Grant.hours.from}〜{acc.lv3Grant.hours.to}{acc.lv3Grant.allowAiFlags ? "／AIの注記があっても自動承認" : ""}</small>}
          {acc.level >= 3 && acc.lv3Grant && (() => {
            const missing = [
              workspace.globalStop && "全体停止を解除",
              acc.paused && "このアカウントを再開",
              !acc.autoSend && "予約送信スイッチをON",
              !workspace.aiTextEnabled && "設定で文章生成（APIモード）をON",
              acc.connectionState !== "connected" && "Threads と連携",
              acc.lv3Grant.budgetYen <= 0 && "Lv.3 の予算を1円以上に",
            ].filter(Boolean) as string[];
            return missing.length ? (
              <Notice icon="paused">自動運用は止まっています。動かすには：{missing.join("／")}</Notice>
            ) : (
              <Notice icon="approval" kind="info">自動運用中：時間枠の約3時間前〜15分前に案をつくり、要確認がなければ自動で予約します。</Notice>
            );
          })()}
          <label className="check mt">
            <input type="checkbox" checked={acc.autoSend} onChange={(e) => update({ autoSend: e.target.checked }, e.target.checked ? "予約送信をONにしました" : "予約送信をOFFにしました")} data-testid="autosend" />
            予約送信スイッチ（{acc.autoSend ? "ON" : "OFF"}）
          </label>
          <div className="actions mt">
            {acc.paused ? (
              <button className="ghost" onClick={() => run(() => client.api.resume("account", acc.id), "再開しました。保留中の予約は選んで再予約してください")}>このアカウントを再開</button>
            ) : (
              <button className="danger" onClick={() => run(() => client.api.stop("account", "手動停止", acc.id), "このアカウントを停止しました")}>このアカウントを停止</button>
            )}
          </div>
          <h3 className="mt">Threads連携</h3>
          <p style={{ fontSize: 13 }}>
            状態：<b>{CONN[acc.connectionState]}</b>
            {acc.handle && <>　@{acc.handle}（ID {acc.remoteId}）</>}
          </p>
          {acc.connectionState === "expired" && <Notice icon="login" kind="bad">認可が切れています。再接続するまで予約は保留されます。</Notice>}
          <div className="actions">
            {acc.connectionState === "pending" && (
              <button onClick={async () => { const p = await run(() => client.api.pendingConnection(acc.id)); if (p) setProfile(p); }}>連携先を確認</button>
            )}
            {acc.connectionState !== "connected" && (
              <button className="primary" onClick={connect}>
                <Img id="login" className="icon40" decorative />{client.mode === "demo" ? "連携する（模擬）" : "Threadsで認可する"}
              </button>
            )}
            {acc.connectionState === "connected" && (
              <button className="danger" onClick={async () => { const r = await run(() => client.api.disconnect(acc.id)); if (r) toast(`連携を解除しました。予約${r.held}件を保留にしました`); }}>連携を解除</button>
            )}
          </div>
          {workspace.mode === "production" && <small>認可後に取得したIDとユーザー名を表示し、本人の確認で紐付けを確定します。</small>}
        </article>
      </div>

      <Modal open={!!profile} onClose={() => setProfile(null)} title="連携先の確認">
        {profile && (
          <>
            <p>認可されたThreadsアカウント：<b>@{profile.username}</b>（ID {profile.remoteId}）</p>
            <p className="muted">権限：{profile.scopes.join(", ")}</p>
            <p>このアカウントを「{acc.name}」に紐付けますか？</p>
            <button className="primary" onClick={async () => { await run(() => client.api.confirmConnect(acc.id, profile.remoteId), "紐付けを確定しました"); setProfile(null); }}>紐付けを確定</button>
          </>
        )}
      </Modal>
      <GrantDialog acc={acc} level={grantOpen} themes={rules.themeRatios.map((t) => t.theme)} onClose={() => setGrantOpen(null)} />
    </div>
  );
}

function GrantDialog({ acc, level, themes, onClose }: { acc: Account; level: Level | null; themes: string[]; onClose: () => void }) {
  const { client, run, workspace } = useOrbit();
  const [g, setG] = useState({ themes, dailyCap: acc.dailyCap, budgetYen: 0, from: "07:00", to: "22:00", allowAiFlags: acc.lv3Grant?.allowAiFlags ?? false });
  return (
    <Modal open={level !== null} onClose={onClose} title={`Lv.${level} を個別に有効化`}>
      <Notice icon="approval">AIが{level === 4 ? "生成・予約・公開に加え、許可枠内の配分を調整" : "設定済みの方針内で生成・予約・公開"}します。人格・費用上限・リンク先・禁止語・レベルは自動変更されません。</Notice>
      <p style={{ fontSize: 13 }}>
        動き方：運用ルールの時間枠のうち許可時間内のものについて、<b>約3時間前〜15分前</b>にAIが案を1件つくり、要確認の項目がなければ自動で承認・予約します。
        予約は公開まで「投稿予定」に表示され、取り消せます。禁止語・類似・事実確認などの要確認がある案は自動承認せず、人の確認待ちになります。
        全体停止中・このアカウントの停止中・予約送信OFFのときは、生成も課金もしません。
      </p>
      <p>対象：<b>{acc.name}</b>（全体予算 {workspace.monthlyCapYen.toLocaleString("ja-JP")}円／月）</p>
      <fieldset style={{ border: 0, padding: 0 }}>
        <legend><small>許可テーマ</small></legend>
        {themes.map((t) => (
          <label key={t} className="check"><input type="checkbox" checked={g.themes.includes(t)} onChange={(e) => setG({ ...g, themes: e.target.checked ? [...g.themes, t] : g.themes.filter((x) => x !== t) })} />{t}</label>
        ))}
      </fieldset>
      <div className="cols">
        <Field label="日次件数"><NumberInput min={1} max={20} value={g.dailyCap} onChange={(n) => setG({ ...g, dailyCap: n })} /></Field>
        <Field label="予算（円／月）" hint="0円では自動生成しません"><NumberInput min={0} value={g.budgetYen} onChange={(n) => setG({ ...g, budgetYen: n })} /></Field>
        <Field label="許可時間（開始）"><input type="time" value={g.from} onChange={(e) => setG({ ...g, from: e.target.value })} /></Field>
        <Field label="許可時間（終了）"><input type="time" value={g.to} onChange={(e) => setG({ ...g, to: e.target.value })} /></Field>
      </div>
      <label className="check mt">
        <input type="checkbox" checked={g.allowAiFlags} onChange={(e) => setG({ ...g, allowAiFlags: e.target.checked })} data-testid="allow-ai-flags" />
        <span>AI の注記があっても自動承認する<br /><small>禁止語・過去投稿との類似・未許可URL・出典必須などの ORBIT の検査は、この設定に関係なく常に有効です。事実を扱う媒体ではオフをおすすめします。</small></span>
      </label>
      <button className="primary" disabled={!g.themes.length} onClick={async () => {
        await run(() => client.api.updateAccount(acc.id, { level: level!, lv3Grant: { themes: g.themes, dailyCap: g.dailyCap, budgetYen: g.budgetYen, hours: { from: g.from, to: g.to }, grantedAt: client.now().toISOString(), allowAiFlags: g.allowAiFlags } }, acc.version), `Lv.${level}を有効化しました`);
        onClose();
      }}>この範囲で有効化</button>
    </Modal>
  );
}

/** Threads 連携失敗の理由を、次に何をすればよいか分かる日本語にする */
export function connectErrorMessage(code: string, detail: string | null): string {
  const d = detail ? `（詳細：${detail}）` : "";
  if (code === "unauthenticated") return `ORBIT SOCIAL のログインが切れていました。ログインし直してから、もう一度「Threadsで認可する」を押してください。${d}`;
  if (code === "forbidden") return `認可の照合に失敗しました。もう一度「Threadsで認可する」を押してください。${d}`;
  if (code === "not_configured") return `サーバーの Threads 設定（アプリID・シークレット・公開URL）が不足しています。${d}`;
  if (code.startsWith("provider_")) return `Threads との通信でエラーになりました。Meta のアプリ設定（リダイレクトURL・テスター承認・シークレット）を確認してください。${d}`;
  return `もう一度お試しください。${d}`;
}

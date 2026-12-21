/**
 * アプリケーションサービス。デモ（ブラウザ内）と本番（/api）の両方がこれを呼ぶ。
 * ownerId は呼び出し側がセッションから確定した値のみを渡す。
 */
import type {
  Account, AuditEvent, Job, Lv3Grant, Media, Mode, NewRow, Persona, PersonaRules, Post, Revision, Source, Tables, Workspace,
} from "@/domain/types";
import { OrbitError, fail } from "@/domain/errors";
import { contentHash } from "@/domain/text";
import { checkContent, type Flag } from "@/domain/checks";
import { validateRatios, validateAutoAdjust } from "@/domain/persona";
import { can, autoSlotCandidates, pickAutoTheme, autoBlockers } from "@/domain/automation";
import { checkConflicts } from "@/domain/schedule";
import { summarize, postInsights, toCsv, latestSnapshots, reactionsOf, rate } from "@/domain/analytics";
import { DAY, HOUR, MIN, jstDate, jstMonth, jstParts, type Clock } from "@/domain/time";
import { buildPrompt, parseCandidates, PROMPT_VERSION, type DraftCandidate } from "@/domain/generation";
import { validateCsv } from "@/domain/csv";
import { assignArm, evaluate, hourBand } from "@/domain/experiments";
import { summarizeLedger } from "@/domain/ledger";
import { isDecimal, toYen } from "@/domain/decimal";
import { parseRss, newItems, canonicalUrl, hostAllowed } from "@/domain/rss";
import { extractPageText, allowedHostsFrom } from "@/domain/page";
import type { Usage } from "@/domain/pricing";
import { proposeThemeAdjust, themeStats } from "@/domain/adjust";
import { traceId, uuid } from "@/domain/ids";
import type { Repo } from "./repo";
import type { Adapters } from "./providers";
import { DeliveryWorker } from "./worker";

export interface Ctx {
  repo: Repo;
  adapters: Adapters;
  clock: Clock;
  ownerId: string;
  actor: string;
  mode: Mode;
  rssAllowedHosts?: string[];
}

export const STATE_LABEL: Record<Post["state"], string> = {
  draft: "下書き",
  review: "要確認",
  approved: "承認済み",
  scheduled: "予約済み",
  publishing: "公開処理中",
  published: "公開済み",
  held: "保留",
  unknown: "送信結果不明",
  failed: "失敗",
  cancelled: "取消",
};

export const HOLD_REASON: Record<string, string> = {
  stopped: "全体停止中のため保留",
  account_paused: "アカウント停止中のため保留",
  overdue: "予定時刻から15分を超えたため保留",
  disconnected: "Threads連携が切れているため保留",
  auth_expired: "認可が切れています。再接続してください",
  account_mismatch: "認可先のアカウントが一致しません。連携を確認してください",
  image_fetch_failed: "画像を取得できませんでした。画像を確認して再予約してください",
  not_approved: "承認済みの版ではないため送信しません",
  daily_cap: "1日の上限件数に達したため保留",
  auto_send_off: "予約送信スイッチがOFFです",
  retries_exhausted: "一時障害が続いたため停止（最大3回）",
  ambiguous: "公開要求後に応答が途切れました。外部の投稿履歴と照合するまで再送しません",
  edited: "編集されたため旧版の予約を取り消しました",
};

export const defaultRules = (): PersonaRules => ({
  schemaVersion: 1, audience: "", tone: "", endings: "", bannedWords: [], avoid: "", imageStyle: "", assetIds: [], cta: "",
  pillars: [], themeRatios: [{ theme: "基本", pct: 100 }], allowedUrls: [], imagePolicy: "sometimes", needsSource: false,
});

export class OrbitService {
  readonly worker: DeliveryWorker;
  constructor(private c: Ctx) {
    this.worker = new DeliveryWorker(c.repo, c.adapters, c.clock);
  }
  private get repo() {
    return this.c.repo;
  }
  private get owner() {
    return this.c.ownerId;
  }
  private now() {
    return this.c.clock.now().toISOString();
  }

  async audit(action: string, target: string, revision: number | null = null, diff: Record<string, unknown> | null = null) {
    // 秘密・トークン付きURL・本文全文は記録しない
    const redacted = diff ? redact(diff) : null;
    await this.repo.insert("audit_events", this.owner, {
      actor: this.c.actor, action, target, revision, redactedDiff: redacted, traceId: traceId(), occurredAt: this.now(),
    } as NewRow<AuditEvent>);
  }

  // ---------- ワークスペース ----------
  async workspace(): Promise<Workspace | null> {
    return (await this.repo.list("workspaces", this.owner))[0] ?? null;
  }
  async requireWorkspace(): Promise<Workspace> {
    return (await this.workspace()) ?? fail("not_found", "初回設定が完了していません");
  }
  async setupWorkspace(input: { timezone: string }): Promise<Workspace> {
    const cur = await this.workspace();
    if (cur) return cur;
    // 本番の初期状態：0件・自動化停止・有料AI予算0円
    const ws = await this.repo.insert("workspaces", this.owner, {
      mode: this.c.mode, globalStop: this.c.mode === "production", stopReason: this.c.mode === "production" ? "初期状態" : null,
      timezone: input.timezone, monthlyCapYen: 0, aiTextEnabled: false, aiImageEnabled: false, onboarded: true, version: 1,
    });
    await this.audit("workspace.setup", ws.id);
    return ws;
  }
  async updateSettings(patch: Partial<Pick<Workspace, "monthlyCapYen" | "aiTextEnabled" | "aiImageEnabled">>, expectedVersion: number) {
    const ws = await this.requireWorkspace();
    if (patch.monthlyCapYen !== undefined && (!Number.isInteger(patch.monthlyCapYen) || patch.monthlyCapYen < 0)) fail("validation", "予算は0以上の整数（円）");
    const next = await this.repo.update("workspaces", this.owner, ws.id, { ...patch, version: ws.version + 1 }, { version: expectedVersion });
    if (!next) fail("conflict", "他の端末で設定が更新されました。再読み込みしてください");
    await this.audit("settings.update", ws.id, null, patch);
    return next!;
  }

  // ---------- アカウント ----------
  async accounts(): Promise<Account[]> {
    return (await this.repo.list("accounts", this.owner)).sort((a, b) => a.createdAt.localeCompare(b.createdAt) || a.slug.localeCompare(b.slug));
  }
  async account(id: string): Promise<Account> {
    return (await this.repo.get("accounts", this.owner, id)) ?? fail("not_found", "アカウントが見つかりません");
  }
  async persona(accountId: string): Promise<Persona> {
    const acc = await this.account(accountId);
    const ps = await this.repo.list("personas", this.owner, { accountId });
    return ps.find((p) => p.version === acc.personaVersion) ?? fail("not_found", "人格設定がありません");
  }
  async personaHistory(accountId: string) {
    return (await this.repo.list("personas", this.owner, { accountId })).sort((a, b) => b.version - a.version);
  }

  async createAccount(input: { name: string; slug: string; avatar: string; rules?: PersonaRules }): Promise<Account> {
    if (!/^[a-z0-9-]{2,32}$/.test(input.slug)) fail("validation", "slug は英小文字・数字・ハイフン2〜32文字");
    if ((await this.accounts()).some((a) => a.slug === input.slug)) fail("conflict", "同じ slug のアカウントがあります");
    const rules = input.rules ?? defaultRules();
    const v = validateRatios(rules.themeRatios);
    if (!v.ok) fail("validation", v.message!);
    // 接続IDの直書きは不可：remoteId/handle は OAuth コールバックでのみ設定
    const acc = await this.repo.insert("accounts", this.owner, {
      slug: input.slug, name: input.name, avatar: input.avatar, provider: "threads", remoteId: null, handle: null,
      connectionState: "unconnected", mode: this.c.mode, paused: true, level: 2, autoSend: false, lv3Grant: null,
      dailyCap: 2, minIntervalMin: 180, slots: ["07:30", "18:30"], weekdays: [0, 1, 2, 3, 4, 5, 6], monthlyCapYen: 0,
      personaVersion: 1, noteRssUrl: null, version: 1,
    });
    await this.repo.insert("personas", this.owner, { accountId: acc.id, version: 1, rules, promptVersion: PROMPT_VERSION, sampleText: null });
    await this.audit("account.create", acc.id);
    return acc;
  }

  async updateAccount(
    id: string,
    patch: Partial<Pick<Account, "name" | "paused" | "level" | "autoSend" | "dailyCap" | "minIntervalMin" | "slots" | "weekdays" | "monthlyCapYen" | "noteRssUrl">> & { lv3Grant?: Lv3Grant | null },
    expectedVersion: number,
  ): Promise<Account> {
    const acc = await this.account(id);
    const forbidden = Object.keys(patch).filter((k) => ["remoteId", "handle", "connectionState", "ownerId", "provider"].includes(k));
    if (forbidden.length) fail("validation", "接続IDは直接変更できません");
    if (patch.level !== undefined && ![1, 2, 3, 4].includes(patch.level)) fail("validation", "レベルは1〜4");
    const level = patch.level ?? acc.level;
    const grant = patch.lv3Grant !== undefined ? patch.lv3Grant : acc.lv3Grant;
    if (level >= 3 && !grant) fail("validation", "Lv.3以上は対象テーマ・日次件数・予算・許可時間を確認して個別に有効化してください");
    if (level < 3 && patch.lv3Grant === undefined && acc.lv3Grant) patch.lv3Grant = null;
    if (patch.dailyCap !== undefined && (patch.dailyCap < 1 || patch.dailyCap > 20)) fail("validation", "日次上限は1〜20件");
    if (patch.slots && patch.slots.some((s) => !/^\d{2}:\d{2}$/.test(s))) fail("validation", "時刻は HH:MM");
    if (patch.noteRssUrl && !hostAllowed(patch.noteRssUrl, this.c.rssAllowedHosts ?? ["note.com"])) fail("validation", "RSSは許可ホスト（note.com）のみ");
    if (patch.autoSend && acc.connectionState !== "connected" && this.c.mode === "production") fail("validation", "連携が完了していないため予約送信をONにできません");
    const next = await this.repo.update("accounts", this.owner, id, { ...patch, version: acc.version + 1 }, { version: expectedVersion });
    if (!next) fail("conflict", "他の端末で更新されています。再読み込みしてください");
    if (patch.paused === true) await this.holdScheduled({ accountId: id }, "account_paused");
    await this.audit("account.update", id, null, patch);
    return next!;
  }

  /** 人格・ルールを新しい版として保存（版は追記のみ） */
  async savePersona(accountId: string, rules: PersonaRules, sampleText: string | null, expectedPersonaVersion: number): Promise<Persona> {
    const acc = await this.account(accountId);
    if (acc.personaVersion !== expectedPersonaVersion) fail("conflict", "人格設定が他の端末で更新されています");
    const v = validateRatios(rules.themeRatios);
    if (!v.ok) fail("validation", v.message!);
    const version = acc.personaVersion + 1;
    const p = await this.repo.insert("personas", this.owner, { accountId, version, rules: { ...rules, schemaVersion: 1 }, promptVersion: PROMPT_VERSION, sampleText });
    const upd = await this.repo.update("accounts", this.owner, accountId, { personaVersion: version, version: acc.version + 1 }, { personaVersion: expectedPersonaVersion });
    if (!upd) fail("conflict", "人格設定が他の端末で更新されています");
    await this.audit("persona.save", accountId, version);
    return p;
  }

  /** 試し書き（AI未設定ならルールに沿った定型の確認文のみ。料金は発生しない） */
  async trialWrite(accountId: string, rules: PersonaRules): Promise<string> {
    const acc = await this.account(accountId);
    const theme = rules.themeRatios[0]?.theme ?? "";
    return `【試し書き】${acc.name}／${rules.tone || "文体未設定"}／テーマ「${theme}」${rules.endings ? `／語尾「${rules.endings}」` : ""}`;
  }

  // ---------- 連携 ----------
  async disconnect(accountId: string) {
    const acc = await this.account(accountId);
    const conns = await this.repo.list("connections", this.owner, { accountId });
    for (const cn of conns) {
      await this.c.adapters.secrets.remove(this.owner, cn.secretRef);
      await this.repo.update("connections", this.owner, cn.id, { connectionState: "revoked" });
    }
    await this.repo.update("accounts", this.owner, accountId, { connectionState: "unconnected", remoteId: null, autoSend: false, version: acc.version + 1 });
    const held = await this.holdScheduled({ accountId }, "disconnected");
    await this.audit("connection.disconnect", accountId);
    return { held };
  }

  // ---------- 投稿 ----------
  async posts(filter: { accountId?: string } = {}) {
    const posts = await this.repo.list("posts", this.owner, filter.accountId ? { accountId: filter.accountId } : undefined);
    return posts.sort((a, b) => (b.scheduledAt ?? b.updatedAt).localeCompare(a.scheduledAt ?? a.updatedAt));
  }
  async post(id: string): Promise<Post> {
    return (await this.repo.get("posts", this.owner, id)) ?? fail("not_found", "投稿が見つかりません");
  }
  async revisions(postId: string): Promise<Revision[]> {
    return (await this.repo.list("revisions", this.owner, { postId })).sort((a, b) => b.version - a.version);
  }
  async currentRevision(post: Post): Promise<Revision> {
    const r = (await this.repo.list("revisions", this.owner, { postId: post.id, version: post.currentVersion }))[0];
    return r ?? fail("not_found", "版が見つかりません");
  }

  private async recentTexts(days = 30) {
    const since = new Date(this.c.clock.now().getTime() - days * DAY).toISOString();
    const posts = (await this.repo.list("posts", this.owner)).filter((p) => p.state !== "cancelled" && p.updatedAt >= since);
    const revs = await this.repo.list("revisions", this.owner);
    const byKey = new Map(revs.map((r) => [r.postId + ":" + r.version, r]));
    return posts.flatMap((p) => {
      const r = byKey.get(p.id + ":" + p.currentVersion);
      return r ? [{ postId: p.id, text: r.text, hash: r.contentHash }] : [];
    });
  }

  private async runChecks(accountId: string, text: string, mediaId: string | null, alt: string | null, sourceIds: string[], selfPostId?: string) {
    const persona = await this.persona(accountId);
    const media = mediaId ? await this.repo.get("media", this.owner, mediaId) : null;
    if (mediaId && !media) fail("validation", "画像が見つかりません");
    if (media && media.accountId !== accountId) fail("forbidden", "他のアカウントの画像は使えません");
    const sources: Source[] = [];
    for (const id of sourceIds) {
      const s = await this.repo.get("sources", this.owner, id);
      if (!s || s.accountId !== accountId) fail("validation", "不明な出典です");
      sources.push(s!);
    }
    const rules = { ...persona.rules, allowedUrls: [...persona.rules.allowedUrls, ...sources.map((s) => s.canonicalUrl)] };
    return checkContent({ text, media, alt, sources, rules, recentTexts: await this.recentTexts(), selfPostId, needsSource: persona.rules.needsSource });
  }

  async createPost(input: { accountId: string; text: string; mediaId: string | null; alt: string | null; sourceIds: string[]; theme?: string | null; requestId: string }) {
    await this.account(input.accountId);
    const dup = (await this.repo.list("jobs", this.owner, { dedupeKey: "post:" + input.requestId }))[0];
    if (dup) return { post: await this.post(String(dup.result?.postId)), check: null, duplicate: true };
    const check = await this.runChecks(input.accountId, input.text, input.mediaId, input.alt, input.sourceIds);
    if (check.blocking) throw new OrbitError("conflict", "過去30日の投稿と完全一致するため作成できません", false, check);
    const post = await this.repo.insert("posts", this.owner, {
      accountId: input.accountId, state: check.flags.length ? "review" : "draft", currentVersion: 1, scheduledAt: null, publishedAt: null,
      remotePostId: null, reason: null, flags: check.flags, theme: input.theme ?? null, experimentArm: null, version: 1,
    });
    await this.repo.insert("revisions", this.owner, {
      accountId: input.accountId, postId: post.id, version: 1, text: input.text, mediaId: input.mediaId, alt: input.alt,
      sourceIds: input.sourceIds, contentHash: contentHash(input.text, input.mediaId), approvedBy: null, approvedAt: null, approvalMethod: null, rulesVersion: null,
    });
    await this.repo.insert("jobs", this.owner, { accountId: input.accountId, kind: "generate", dedupeKey: "post:" + input.requestId, runAt: this.now(), status: "done", payload: {}, result: { postId: post.id } });
    await this.audit("post.create", post.id, 1);
    return { post, check, duplicate: false };
  }

  /** 編集：版を進め、旧承認・予約を無効化 */
  async editPost(id: string, input: { text: string; mediaId: string | null; alt: string | null; sourceIds?: string[] }, expectedVersion: number) {
    const post = await this.post(id);
    if (post.currentVersion !== expectedVersion) fail("conflict", "他の端末で編集されています。最新の版を読み込んでください");
    if (["publishing", "published", "unknown"].includes(post.state)) fail("conflict", "公開処理中・公開済みの投稿は編集できません");
    const cur = await this.currentRevision(post);
    const sourceIds = input.sourceIds ?? cur.sourceIds;
    const check = await this.runChecks(post.accountId, input.text, input.mediaId, input.alt, sourceIds, post.id);
    if (check.blocking) throw new OrbitError("conflict", "過去30日の投稿と完全一致します", false, check);
    const version = post.currentVersion + 1;
    const wasScheduled = post.state === "scheduled" || post.state === "approved" || post.state === "held";
    const next = await this.repo.update(
      "posts", this.owner, id,
      { currentVersion: version, state: check.flags.length ? "review" : "draft", scheduledAt: null, reason: wasScheduled ? HOLD_REASON.edited! : null, flags: check.flags, version: post.version + 1 },
      { currentVersion: expectedVersion },
    );
    if (!next) fail("conflict", "他の端末で編集されています");
    await this.repo.insert("revisions", this.owner, {
      accountId: post.accountId, postId: id, version, text: input.text, mediaId: input.mediaId, alt: input.alt, sourceIds,
      contentHash: contentHash(input.text, input.mediaId), approvedBy: null, approvedAt: null, approvalMethod: null, rulesVersion: null,
    });
    await this.audit("post.edit", id, version);
    return { post: next!, check };
  }

  async approve(id: string, version: number, method: "manual" | "auto" = "manual") {
    const post = await this.post(id);
    if (post.currentVersion !== version) fail("conflict", "承認しようとした版は最新ではありません");
    if (!["draft", "review"].includes(post.state)) fail("conflict", `この状態（${STATE_LABEL[post.state]}）では承認できません`);
    const acc = await this.account(post.accountId);
    if (method === "auto" && !can(acc, "auto_approve")) fail("forbidden", "このレベルでは自動承認できません");
    const rev = await this.currentRevision(post);
    const check = await this.runChecks(post.accountId, rev.text, rev.mediaId, rev.alt, rev.sourceIds, post.id);
    if (check.blocking) throw new OrbitError("conflict", "過去投稿と完全一致します", false, check);
    // 自動承認は要確認フラグがあれば不可（人の確認に戻す）
    if (method === "auto" && check.flags.length) {
      await this.repo.update("posts", this.owner, id, { state: "review", flags: check.flags });
      fail("held", "要確認の項目があるため自動承認しません");
    }
    const ts = this.now();
    await this.repo.update("revisions", this.owner, rev.id, { approvedBy: this.c.actor, approvedAt: ts, approvalMethod: method, rulesVersion: acc.personaVersion });
    const next = await this.repo.update("posts", this.owner, id, { state: "approved", flags: check.flags, reason: null, version: post.version + 1 }, { currentVersion: version });
    if (!next) fail("conflict", "版が更新されました");
    await this.audit("post.approve", id, version, { method, flags: check.flags });
    return next!;
  }

  async reject(id: string, reason: string) {
    const post = await this.post(id);
    if (!["draft", "review", "approved"].includes(post.state)) fail("conflict", "この状態では差戻しできません");
    const next = await this.repo.update("posts", this.owner, id, { state: "draft", reason: `差戻し：${reason}`, version: post.version + 1 });
    await this.audit("post.reject", id, post.currentVersion, { reason });
    return next!;
  }

  async schedule(id: string, version: number, scheduledAt: string, opts: { force?: boolean } = {}) {
    const post = await this.post(id);
    if (post.currentVersion !== version) fail("conflict", "予約しようとした版は最新ではありません");
    if (!["approved", "held", "scheduled", "failed"].includes(post.state)) fail("conflict", "承認済みの投稿のみ予約できます");
    const rev = await this.currentRevision(post);
    if (!rev.approvedAt) fail("conflict", "この版は承認されていません");
    if (Number.isNaN(Date.parse(scheduledAt))) fail("validation", "日時が不正です");
    if (Date.parse(scheduledAt) < this.c.clock.now().getTime() - 60_000) fail("validation", "過去の日時には予約できません");
    const acc = await this.account(post.accountId);
    const others = (await this.repo.list("posts", this.owner, { accountId: post.accountId }))
      .filter((p) => p.state === "scheduled" && p.scheduledAt && p.id !== id)
      .map((p) => ({ id: p.id, accountId: p.accountId, scheduledAt: p.scheduledAt! }));
    const conflict = checkConflicts({ id, accountId: post.accountId, scheduledAt }, others, acc);
    if (conflict.messages.length && !opts.force) throw new OrbitError("conflict", conflict.messages.join("／"), false, conflict);
    let arm = post.experimentArm;
    const exp = (await this.repo.list("experiments", this.owner, { accountId: post.accountId, status: "running" }))[0];
    if (exp && !arm) {
      const asg = await this.repo.list("assignments", this.owner, { experimentId: exp.id });
      const allPosts = await this.repo.list("posts", this.owner, { accountId: post.accountId });
      const existing = asg.map((a) => {
        const p = allPosts.find((x) => x.id === a.postId);
        const d = new Date(Date.parse(p?.scheduledAt ?? p?.publishedAt ?? scheduledAt) + 9 * HOUR);
        return { arm: a.arm, weekday: d.getUTCDay(), hourBand: hourBand(d.getUTCHours()) };
      });
      const d = new Date(Date.parse(scheduledAt) + 9 * HOUR);
      arm = assignArm(exp.config.arms, existing, { weekday: d.getUTCDay(), hourBand: hourBand(d.getUTCHours()) });
      await this.repo.insert("assignments", this.owner, { accountId: post.accountId, experimentId: exp.id, postId: id, arm });
    }
    const next = await this.repo.update("posts", this.owner, id, { state: "scheduled", scheduledAt, reason: null, experimentArm: arm, version: post.version + 1 }, { currentVersion: version });
    if (!next) fail("conflict", "版が更新されました");
    // 結果不明・失敗の送信記録を再予約で再利用しない（照合済みの unknown のみ明示操作で解除）
    await this.audit("post.schedule", id, version, { scheduledAt, warnings: conflict.messages });
    return { post: next!, warnings: conflict.messages };
  }

  async cancel(id: string) {
    const post = await this.post(id);
    if (post.state === "published") {
      // ローカル取消は外部削除にならない
      fail("conflict", "公開済みの投稿はアプリ内で取り消しても外部からは削除されません。Threadsで削除してください");
    }
    if (post.state === "publishing") fail("conflict", "公開処理中は取り消せません（既送信分は撤回できません）");
    const next = await this.repo.update("posts", this.owner, id, { state: "cancelled", scheduledAt: null, version: post.version + 1 });
    await this.audit("post.cancel", id, post.currentVersion);
    return next!;
  }

  /** 送信結果不明の投稿：外部で未公開と本人が確認した場合のみ再予約可能にする */
  async resolveUnknown(id: string, resolution: "confirmed_unpublished" | "confirmed_published", remoteId?: string) {
    const post = await this.post(id);
    if (post.state !== "unknown") fail("conflict", "送信結果不明の投稿ではありません");
    const d = (await this.repo.list("deliveries", this.owner, { postId: id, version: post.currentVersion }))[0];
    if (resolution === "confirmed_published") {
      await this.repo.update("posts", this.owner, id, { state: "published", publishedAt: post.scheduledAt ?? this.now(), remotePostId: remoteId ?? null, reason: null });
      if (d) await this.repo.update("deliveries", this.owner, d.id, { stage: "published", remoteId: remoteId ?? null, leaseOwner: null });
    } else {
      await this.repo.update("posts", this.owner, id, { state: "held", reason: "外部で未公開を確認済み。日時を選んで再予約してください" });
      if (d) await this.repo.update("deliveries", this.owner, d.id, { stage: "reserved", containerId: null, attempt: 0, nextAttemptAt: null, leaseOwner: null, lastError: "本人確認により再送可" });
    }
    await this.audit("post.resolve_unknown", id, post.currentVersion, { resolution });
  }

  // ---------- 停止・再開 ----------
  private async holdScheduled(filter: { accountId?: string }, reason: string) {
    const posts = await this.repo.list("posts", this.owner, { state: "scheduled", ...(filter.accountId ? { accountId: filter.accountId } : {}) });
    for (const p of posts) await this.repo.update("posts", this.owner, p.id, { state: "held", reason: HOLD_REASON[reason] ?? reason });
    return posts.length;
  }
  async stop(scope: "all" | "account", reason: string, accountId?: string) {
    const ws = await this.requireWorkspace();
    if (scope === "all") await this.repo.update("workspaces", this.owner, ws.id, { globalStop: true, stopReason: reason || "手動停止", version: ws.version + 1 });
    else {
      const acc = await this.account(accountId ?? fail("validation", "accountId が必要です"));
      await this.repo.update("accounts", this.owner, acc.id, { paused: true, version: acc.version + 1 });
    }
    const held = await this.holdScheduled(scope === "all" ? {} : { accountId }, scope === "all" ? "stopped" : "account_paused");
    const inFlight = (await this.repo.list("posts", this.owner, { state: "publishing" })).filter((p) => scope === "all" || p.accountId === accountId).length;
    await this.audit("automation.stop", scope === "all" ? ws.id : accountId!, null, { scope, reason });
    return { held, inFlight, published: (await this.repo.list("posts", this.owner, { state: "published" })).length };
  }
  /** 再開：フラグを戻すだけ。保留分は本人が選んで再予約（過去分を一括送信しない） */
  async resume(scope: "all" | "account", accountId?: string) {
    const ws = await this.requireWorkspace();
    if (scope === "all") await this.repo.update("workspaces", this.owner, ws.id, { globalStop: false, stopReason: null, version: ws.version + 1 });
    else {
      const acc = await this.account(accountId ?? fail("validation", "accountId が必要です"));
      await this.repo.update("accounts", this.owner, acc.id, { paused: false, version: acc.version + 1 });
    }
    const held = (await this.repo.list("posts", this.owner, { state: "held" })).filter((p) => scope === "all" || p.accountId === accountId).length;
    const inFlight = (await this.repo.list("posts", this.owner, { state: "publishing" })).length;
    await this.audit("automation.resume", scope === "all" ? ws.id : accountId!, null, { scope });
    return { held, inFlight };
  }

  // ---------- 生成 ----------
  async sources(accountId: string) {
    return (await this.repo.list("sources", this.owner, { accountId })).sort((a, b) => b.checkedAt.localeCompare(a.checkedAt));
  }
  async media(accountId: string) {
    return this.repo.list("media", this.owner, { accountId });
  }
  async addSource(accountId: string, input: { url: string; title: string; excerpt: string }) {
    await this.account(accountId);
    if (!/^https:\/\//.test(input.url)) fail("validation", "https のURLのみ");
    const url = canonicalUrl(input.url);
    const s = await this.repo.insert("sources", this.owner, { accountId, canonicalUrl: url, guid: url, title: input.title.slice(0, 200), excerpt: input.excerpt.slice(0, 1000), checkedAt: this.now(), used: false });
    await this.audit("source.add", s.id);
    return s;
  }
  /**
   * 資料URLの登録：人格設定の「許可URL」にあるサイトのページだけを取得し、タイトルと本文の要点を資料として保存する。
   * 取り込んだ文章は AI に渡す資料で、公開本文にそのまま使うものではない。同じURLは取り直して更新する。
   */
  async addSourceUrl(accountId: string, url: string) {
    await this.account(accountId);
    const fetcher = this.c.adapters.page ?? fail("not_configured", "資料URLの取得が使えません");
    let u: URL;
    try {
      u = new URL(url.trim());
    } catch {
      return fail("validation", "URLの形式が正しくありません");
    }
    if (u.protocol !== "https:") fail("validation", "https で始まるURLだけ登録できます");
    const persona = await this.persona(accountId);
    const hosts = allowedHostsFrom(persona.rules.allowedUrls);
    if (!hostAllowed(u.toString(), hosts)) fail("forbidden", `人格設定の「許可URL」にないサイトです（${u.hostname}）。先に許可URLへ追加してください`);
    const page = await fetcher!.fetch(u.toString(), hosts);
    const { title, text } = extractPageText(page.html);
    if (!text.trim()) fail("validation", "ページから文章を取り出せませんでした");
    const canonical = canonicalUrl(page.finalUrl);
    const data = { canonicalUrl: canonical, guid: canonical, title: title || u.hostname, excerpt: text, checkedAt: this.now() };
    const existing = (await this.repo.list("sources", this.owner, { accountId })).find((s) => s.guid === canonical || s.canonicalUrl === canonical);
    const saved = existing ? (await this.repo.update("sources", this.owner, existing.id, data))! : await this.repo.insert("sources", this.owner, { accountId, ...data, used: false });
    await this.audit("source.fetch", saved.id, null, { host: new URL(canonical).hostname, chars: text.length });
    return saved;
  }
  async addMedia(accountId: string, input: { bytes: Uint8Array; mime: string; alt: string; rights: Media["rights"]; label: string; generated?: boolean }) {
    await this.account(accountId);
    if (!["image/jpeg", "image/png", "image/webp"].includes(input.mime)) fail("validation", "JPEG／PNG／WebPのみ");
    if (input.bytes.byteLength > 8 * 1024 * 1024) fail("validation", "8MB以下にしてください");
    const { objectKey, sha256 } = await this.c.adapters.media.put(this.owner, input.bytes, input.mime);
    const m = await this.repo.insert("media", this.owner, { accountId, objectKey, mime: input.mime, sha256, rights: input.rights, alt: input.alt, generated: !!input.generated, label: input.label });
    await this.audit("media.add", m.id);
    return m;
  }

  /** 生成：予算を原子的に予約 → 生成 → スキーマ検査 → 候補3件。AI未設定・0円なら有料処理を呼ばない */
  async generateDrafts(input: { accountId: string; theme: string; sourceIds: string[]; memo: string; requestId: string }, opts: { extraCapYen?: number } = {}) {
    const acc = await this.account(input.accountId);
    if (!can(acc, "draft")) fail("forbidden", "Lv.1 では文章案を作りません（企画のみ）");
    const ws = await this.requireWorkspace();
    const prev = (await this.repo.list("jobs", this.owner, { dedupeKey: "gen:" + input.requestId }))[0];
    if (prev) return prev;
    const gen = this.c.adapters.text;
    if (!gen || !ws.aiTextEnabled) fail("not_configured", "文章生成（APIモード）が未設定です。手入力・CSV取込を使ってください");
    const maxYen = gen!.maxEstimateYen();
    const job = await this.repo.insert("jobs", this.owner, { accountId: acc.id, kind: "generate", dedupeKey: "gen:" + input.requestId, runAt: this.now(), status: "running", payload: { theme: input.theme }, result: null });
    const reserve = await this.repo.reserveBudget({ ownerId: this.owner, accountId: acc.id, jobId: job.id, maxYen: maxYen ?? -1, month: jstMonth(this.c.clock.now()), globalCapYen: ws.monthlyCapYen, accountCapYen: minPositive(acc.monthlyCapYen, opts.extraCapYen) });
    if (!reserve.ok) {
      const msg = reserve.reason === "unknown_price" ? "単価が不明なため保留しました" : reserve.reason === "cap_zero" ? "有料AI予算が0円のため実行しません" : "月の予算上限を超えるため実行しません";
      await this.repo.update("jobs", this.owner, job.id, { status: "held", result: { reason: reserve.reason } });
      throw new OrbitError(reserve.reason === "unknown_price" ? "held" : "budget_exceeded", msg);
    }
    const persona = await this.persona(acc.id);
    const sources = (await this.sources(acc.id)).filter((s) => input.sourceIds.includes(s.id));
    const prompt = buildPrompt({ accountName: acc.name, rules: persona.rules, theme: input.theme, memo: input.memo, sources: sources.map((s) => ({ id: s.id, title: s.title, excerpt: s.excerpt, url: s.canonicalUrl })), recentTexts: (await this.recentTexts()).map((r) => r.text) });
    let raw: string, costYen: number, usage: Usage | undefined;
    try {
      ({ raw, costYen, usage } = await gen!.generate(prompt));
    } catch (e) {
      await this.settle(reserve.reservationId, 0, job.id, acc.id);
      await this.repo.update("jobs", this.owner, job.id, { status: "failed", result: { reason: (e as Error).message } });
      throw new OrbitError("internal", `生成に失敗しました（${(e as Error).message.slice(0, 200)}）`, true);
    }
    await this.settle(reserve.reservationId, costYen, job.id, acc.id, usage);
    const parsed = parseCandidates(raw, sources.map((s) => s.id));
    if (!parsed.ok) {
      await this.repo.update("jobs", this.owner, job.id, { status: "held", result: { reason: parsed.reason } });
      fail("held", `生成結果を保留しました（${parsed.reason}）`);
    }
    const recent = await this.recentTexts();
    const candidates = (parsed as { candidates: DraftCandidate[] }).candidates.map((c) => {
      const chk = checkContent({ text: c.text, media: null, alt: null, sources, rules: { ...persona.rules, allowedUrls: [...persona.rules.allowedUrls, ...sources.map((s) => s.canonicalUrl)] }, recentTexts: recent, needsSource: persona.rules.needsSource });
      return { ...c, checkFlags: chk.flags, duplicate: chk.blocking, similarTo: chk.similarTo };
    });
    const done = await this.repo.update("jobs", this.owner, job.id, { status: "done", result: { candidates, estimateYen: maxYen, costYen: Math.round(costYen * 100) / 100, usage: usage ?? null, warn: reserve.warn, generator: gen!.label } });
    return done!;
  }
  /** 最近つくった案（画面を閉じても見直せるように）。費用をかけて作った結果なので、成功したものを新しい順に返す */
  async recentDrafts(accountId: string, limit = 3) {
    await this.account(accountId);
    const jobs = await this.repo.list("jobs", this.owner, { accountId, kind: "generate", status: "done" });
    return jobs
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
      .slice(0, Math.max(1, Math.min(limit, 5)))
      .map((j) => ({ id: j.id, createdAt: j.createdAt, theme: String((j.payload as { theme?: unknown }).theme ?? ""), result: j.result }));
  }
  async job(id: string): Promise<Job> {
    return (await this.repo.get("jobs", this.owner, id)) ?? fail("not_found", "ジョブが見つかりません");
  }
  /**
   * 予約を確定し、費用を帳簿に記録する。
   * usage あり：米ドル実費（トークン数×単価）を USD で記録し、円は設定レートでの換算。
   * usage なし：設定単価（上限見積）なので推計として記録する。
   * 予算の予約額は整数円のため切り上げて確定する（上限判定を甘くしない）。
   */
  private async settle(reservationId: string, costYen: number, jobId: string, accountId: string, usage?: Usage) {
    await this.repo.update("reservations", this.owner, reservationId, { state: "settled", maxYen: Math.ceil(costYen - 1e-9) });
    if (costYen <= 0) return;
    const date = jstDate(this.c.clock.now());
    if (usage)
      await this.repo.insert("ledger", this.owner, { accountId, kind: "cost", date, medium: "AI API", amount: usage.usd.toFixed(4), currency: "USD", rate: String(usage.rate), yen: String(Math.round(costYen)), estimated: false, externalRef: null, jobId, memo: `生成費用（入力${usage.inputTokens}・出力${usage.outputTokens}トークン）` });
    else
      await this.repo.insert("ledger", this.owner, { accountId, kind: "cost", date, medium: "AI API", amount: String(costYen), currency: "JPY", rate: "1", yen: String(costYen), estimated: true, externalRef: null, jobId, memo: "生成費用（設定単価による推計）" });
  }

  async generateImage(input: { accountId: string; brief: string; requestId: string }) {
    const acc = await this.account(input.accountId);
    const ws = await this.requireWorkspace();
    const gen = this.c.adapters.image;
    if (!gen || !ws.aiImageEnabled) fail("not_configured", "画像生成（APIモード）が未設定です。登録画像を使ってください");
    const job = await this.repo.insert("jobs", this.owner, { accountId: acc.id, kind: "generate", dedupeKey: "img:" + input.requestId, runAt: this.now(), status: "running", payload: { brief: input.brief }, result: null });
    const reserve = await this.repo.reserveBudget({ ownerId: this.owner, accountId: acc.id, jobId: job.id, maxYen: gen!.maxEstimateYen() ?? -1, month: jstMonth(this.c.clock.now()), globalCapYen: ws.monthlyCapYen, accountCapYen: acc.monthlyCapYen > 0 ? acc.monthlyCapYen : null });
    if (!reserve.ok) {
      await this.repo.update("jobs", this.owner, job.id, { status: "held", result: { reason: reserve.reason } });
      throw new OrbitError(reserve.reason === "unknown_price" ? "held" : "budget_exceeded", "予算・単価の条件により画像生成を保留しました");
    }
    const persona = await this.persona(acc.id);
    const out = await gen!.generate(input.brief, persona.rules.imageStyle);
    await this.settle(reserve.reservationId, out.costYen, job.id, acc.id);
    const m = await this.addMedia(acc.id, { bytes: out.bytes, mime: out.mime, alt: "", rights: "generated", label: `生成画像（${gen!.label}）`, generated: true });
    await this.repo.update("jobs", this.owner, job.id, { status: "done", result: { mediaId: m.id } });
    return m;
  }

  // ---------- CSV 取込 ----------
  async previewCsv(csv: string) {
    const accs = await this.accounts();
    const media = await this.repo.list("media", this.owner);
    const hashes = new Set((await this.recentTexts()).map((r) => r.hash));
    return validateCsv(csv, { slugs: accs.map((a) => a.slug), mediaKeys: media.map((m) => m.objectKey), existingHashes: hashes });
  }
  async importCsv(csv: string, requestId: string) {
    const { rows, headerError } = await this.previewCsv(csv);
    if (headerError) fail("validation", headerError);
    const bad = rows.filter((r) => r.errors.length || r.duplicateOf !== null);
    if (bad.length) throw new OrbitError("validation", `${bad.length}行にエラー・重複があります`, false, bad);
    const accs = await this.accounts();
    const media = await this.repo.list("media", this.owner);
    const created: string[] = [];
    for (const r of rows) {
      const acc = accs.find((a) => a.slug === r.accountSlug)!;
      const src = r.sourceUrl ? await this.addSource(acc.id, { url: r.sourceUrl, title: r.sourceUrl, excerpt: "" }) : null;
      const m = r.mediaKey ? media.find((x) => x.objectKey === r.mediaKey && x.accountId === acc.id) ?? null : null;
      const { post } = await this.createPost({ accountId: acc.id, text: r.text, mediaId: m?.id ?? null, alt: m?.alt ?? null, sourceIds: src ? [src.id] : [], requestId: `${requestId}:${r.line}` });
      created.push(post.id);
    }
    return { created: created.length };
  }

  // ---------- note RSS ----------
  async syncRss(accountId: string) {
    const acc = await this.account(accountId);
    if (!acc.noteRssUrl) fail("validation", "RSSのURLが未設定です");
    const fetcher = this.c.adapters.feed ?? fail("not_configured", "RSS取得が未設定です");
    const xml = await fetcher.fetch(acc.noteRssUrl!);
    // 許可ホスト以外の項目は数えず保存もしない
    const items = parseRss(xml).filter((it) => hostAllowed(it.url, this.c.rssAllowedHosts ?? ["note.com"]));
    const known = await this.sources(accountId);
    const { fresh, markRead } = newItems(items, known, known.length === 0);
    for (const it of [...markRead, ...fresh]) {
      try {
        await this.repo.insert("sources", this.owner, { accountId, canonicalUrl: canonicalUrl(it.url), guid: it.guid, title: it.title, excerpt: it.excerpt, checkedAt: this.now(), used: markRead.includes(it) });
      } catch (e) {
        if (!(e instanceof OrbitError && e.code === "conflict")) throw e;
      }
    }
    await this.audit("rss.sync", accountId, null, { fresh: fresh.length, markedRead: markRead.length });
    return { fresh: fresh.length, markedRead: markRead.length };
  }

  // ---------- ダッシュボード・分析 ----------
  async dashboard(accountId: string | null, days: 7 | 30) {
    const accs = await this.accounts();
    const ids = accountId ? [accountId] : accs.map((a) => a.id);
    if (accountId && !accs.some((a) => a.id === accountId)) fail("not_found", "アカウントが見つかりません");
    const [daily, posts, snapshots] = await Promise.all([
      this.repo.list("account_daily", this.owner), this.repo.list("posts", this.owner), this.repo.list("post_snapshots", this.owner),
    ]);
    const today = jstDate(this.c.clock.now());
    const summary = summarize({ accountIds: ids, days, today, daily, posts, snapshots });
    const nowIso = this.now();
    const upcoming = posts
      .filter((p) => ids.includes(p.accountId) && p.state === "scheduled" && p.scheduledAt && p.scheduledAt >= nowIso)
      .sort((a, b) => a.scheduledAt!.localeCompare(b.scheduledAt!));
    const recs = (await this.repo.list("recommendations", this.owner)).filter((r) => ids.includes(r.accountId) && !r.revertedAt);
    return { today, days, accountIds: ids, summary, upcoming, recommendations: recs, accounts: accs };
  }

  async insights(f: { accountId?: string; days: number; format?: "all" | "image" | "text"; weekday?: number; hourBand?: number }) {
    const [posts, revisions, snapshots] = await Promise.all([this.repo.list("posts", this.owner), this.repo.list("revisions", this.owner), this.repo.list("post_snapshots", this.owner)]);
    const since = new Date(this.c.clock.now().getTime() - f.days * DAY).toISOString();
    const prevSince = new Date(this.c.clock.now().getTime() - 2 * f.days * DAY).toISOString();
    const filt = (list: ReturnType<typeof postInsights>) =>
      list.filter(
        (x) =>
          (!f.accountId || x.accountId === f.accountId) &&
          (!f.format || f.format === "all" || (f.format === "image") === x.hasImage) &&
          (f.weekday === undefined || x.weekday === f.weekday) &&
          (f.hourBand === undefined || hourBand(x.hour) === f.hourBand),
      );
    const all = filt(postInsights(posts, revisions, snapshots));
    const cur = all.filter((x) => x.publishedAt >= since);
    const prev = all.filter((x) => x.publishedAt >= prevSince && x.publishedAt < since);
    const agg = (xs: typeof cur) => {
      const withViews = xs.filter((x) => x.views !== null);
      const views = withViews.length ? withViews.reduce((a, x) => a + x.views!, 0) : null;
      const rx = xs.filter((x) => x.reactions !== null);
      const reactions = rx.length ? rx.reduce((a, x) => a + x.reactions!, 0) : null;
      return { n: xs.length, views, reactions, rate: rate(reactions, views), missing: xs.length - withViews.length };
    };
    const syncedAt = snapshots.map((s) => s.observedAt).sort().at(-1) ?? null;
    return { posts: cur, current: agg(cur), previous: agg(prev), syncedAt };
  }
  async insightsCsv(f: Parameters<OrbitService["insights"]>[0]) {
    const { posts } = await this.insights(f);
    const accs = await this.accounts();
    return toCsv([
      ["account", "published_at", "has_image", "views", "reactions", "reaction_rate", "observed_at", "text"],
      ...posts.map((p) => [accs.find((a) => a.id === p.accountId)?.slug ?? "", p.publishedAt, p.hasImage ? 1 : 0, p.views, p.reactions, p.rate === null ? null : p.rate.toFixed(4), p.observedAt, p.text]),
    ]);
  }

  // ---------- 実験 ----------
  async experiments() {
    return this.repo.list("experiments", this.owner);
  }
  async createExperiment(input: { accountId: string; hypothesis: string; variable: string; arms: [string, string]; days: number; minN: number }) {
    await this.account(input.accountId);
    if (!input.hypothesis.trim() || !input.variable.trim()) fail("validation", "仮説と変更する1要素を入力してください");
    if ((await this.repo.list("experiments", this.owner, { accountId: input.accountId, status: "running" })).length) fail("conflict", "この媒体では実験が進行中です（1週に1要素）");
    if (input.days < 14 || input.minN < 10) fail("validation", "観察基準は各群10件以上・14日以上です");
    const start = this.c.clock.now();
    const e = await this.repo.insert("experiments", this.owner, {
      accountId: input.accountId, hypothesis: input.hypothesis, variable: input.variable, metric: "reaction_rate_24h",
      startAt: start.toISOString(), endAt: new Date(start.getTime() + input.days * DAY).toISOString(), minN: input.minN, status: "running", config: { arms: input.arms },
    });
    await this.audit("experiment.create", e.id);
    return e;
  }
  async evaluateExperiment(id: string) {
    const exp = (await this.repo.get("experiments", this.owner, id)) ?? fail("not_found", "実験が見つかりません");
    const asg = await this.repo.list("assignments", this.owner, { experimentId: id });
    const snaps = await this.repo.list("post_snapshots", this.owner, { accountId: exp!.accountId });
    // 公開24時間後（以降で最も近い）の反応率
    const values = new Map<string, number | null>();
    for (const a of asg) {
      const s = snaps.filter((x) => x.postId === a.postId && x.ageHours >= 24).sort((x, y) => x.ageHours - y.ageHours)[0];
      values.set(a.postId, s ? rate(reactionsOf(s), s.views) : null);
    }
    return evaluate(exp!, asg, values, this.c.clock.now());
  }
  /** 方針への適用（推奨として記録し、元に戻せる） */
  async applyExperiment(id: string, winnerArm: string) {
    const exp = (await this.repo.get("experiments", this.owner, id)) ?? fail("not_found", "実験が見つかりません");
    const ev = await this.evaluateExperiment(id);
    if (ev.status !== "ready") throw new OrbitError("held", "観察基準に達していないため保留です", false, ev.reasons);
    const persona = await this.persona(exp!.accountId);
    const after = { imagePolicy: winnerArm.includes("なし") ? "never" : "always" } as const;
    const rec = await this.repo.insert("recommendations", this.owner, {
      accountId: exp!.accountId, reason: `実験「${exp!.hypothesis}」の観察結果を方針に反映`, kind: "idea",
      beforeJson: { imagePolicy: persona.rules.imagePolicy }, afterJson: after, appliedAt: null, revertedAt: null,
    });
    await this.applyRecommendation(rec.id);
    await this.repo.update("experiments", this.owner, id, { status: "applied" });
    return rec;
  }

  // ---------- 推奨（編集長の提案・Lv.4の配分調整） ----------
  async applyRecommendation(id: string, opts: { auto?: boolean } = {}) {
    const rec = (await this.repo.get("recommendations", this.owner, id)) ?? fail("not_found", "提案が見つかりません");
    const acc = await this.account(rec!.accountId);
    const persona = await this.persona(acc.id);
    if (opts.auto) {
      if (!can(acc, "auto_adjust")) fail("forbidden", "Lv.4 以外は自動調整しません");
      const keys = Object.keys(rec!.afterJson);
      if (keys.some((k) => k !== "themeRatios")) fail("forbidden", "自動変更できるのは許可枠内の配分のみです");
      const weekAgo = new Date(this.c.clock.now().getTime() - 7 * DAY).toISOString();
      const recent = (await this.repo.list("recommendations", this.owner, { accountId: acc.id })).filter((r) => r.appliedAt && r.appliedAt >= weekAgo && !r.revertedAt);
      if (recent.length) fail("forbidden", "自動調整は1週に1要素までです");
      const err = validateAutoAdjust(persona.rules.themeRatios, rec!.afterJson.themeRatios as PersonaRules["themeRatios"]);
      if (err) fail("forbidden", err);
    }
    const rules = { ...persona.rules, ...(rec!.afterJson as Partial<PersonaRules>) };
    await this.savePersona(acc.id, rules, persona.sampleText, acc.personaVersion);
    const r = await this.repo.update("recommendations", this.owner, id, { appliedAt: this.now(), revertedAt: null });
    await this.audit("recommendation.apply", id, null, { auto: !!opts.auto });
    return r!;
  }
  async revertRecommendation(id: string) {
    const rec = (await this.repo.get("recommendations", this.owner, id)) ?? fail("not_found", "提案が見つかりません");
    if (!rec!.appliedAt) fail("conflict", "適用されていません");
    const acc = await this.account(rec!.accountId);
    const persona = await this.persona(acc.id);
    await this.savePersona(acc.id, { ...persona.rules, ...(rec!.beforeJson as Partial<PersonaRules>) }, persona.sampleText, acc.personaVersion);
    const r = await this.repo.update("recommendations", this.owner, id, { revertedAt: this.now() });
    await this.audit("recommendation.revert", id);
    return r!;
  }

  // ---------- 企画 ----------
  async pitches() {
    return (await this.repo.list("pitches", this.owner)).sort((a, b) => b.week.localeCompare(a.week));
  }
  async decidePitch(id: string, decision: "adopted" | "held" | "rejected", input?: { slug: string; avatar: string }) {
    const p = (await this.repo.get("pitches", this.owner, id)) ?? fail("not_found", "企画が見つかりません");
    if (p!.decision === "adopted") fail("conflict", "採用済みです");
    let createdAccountId: string | null = null;
    if (decision === "adopted") {
      // 採用で未接続・停止の設定だけを作る。SNSアカウント開設は本人が行う
      const acc = await this.createAccount({
        name: p!.topic, slug: input?.slug ?? `pitch-${id.slice(0, 6)}`, avatar: input?.avatar ?? "launch",
        rules: { ...defaultRules(), audience: p!.audience, pillars: [p!.topic], themeRatios: [{ theme: p!.topic, pct: 100 }] },
      });
      createdAccountId = acc.id;
    }
    const r = await this.repo.update("pitches", this.owner, id, { decision, createdAccountId });
    await this.audit("pitch.decide", id, null, { decision });
    return r!;
  }

  // ---------- 収支 ----------
  async ledger() {
    const list = (await this.repo.list("ledger", this.owner)).sort((a, b) => b.date.localeCompare(a.date));
    return { entries: list, months: summarizeLedger(list) };
  }
  async addLedger(input: { date: string; medium: string; kind: "revenue" | "cost"; amount: string; currency: string; rate: string | null; estimated: boolean; memo: string; accountId: string | null }) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(input.date)) fail("validation", "日付は YYYY-MM-DD");
    if (!isDecimal(input.amount) || input.amount.startsWith("-")) fail("validation", "金額は0以上の数値");
    if (input.rate !== null && input.rate !== "" && !isDecimal(input.rate)) fail("validation", "換算レートが不正です");
    if (!/^[A-Z]{3}$/.test(input.currency)) fail("validation", "通貨は3文字コード（JPY, USD など）");
    if (input.accountId) await this.account(input.accountId);
    const rateV = input.currency === "JPY" ? "1" : input.rate || null;
    const yen = rateV ? toYen(input.amount, rateV) : null;
    const e = await this.repo.insert("ledger", this.owner, { ...input, rate: rateV, yen, externalRef: null, jobId: null });
    await this.audit("ledger.add", e.id, null, { kind: input.kind, currency: input.currency });
    return e;
  }
  async budgetStatus() {
    const ws = await this.requireWorkspace();
    const month = jstMonth(this.c.clock.now());
    const res = (await this.repo.list("reservations", this.owner)).filter((r) => r.month === month);
    const settled = res.filter((r) => r.state === "settled").reduce((a, r) => a + r.maxYen, 0);
    const reserved = res.filter((r) => r.state === "reserved").reduce((a, r) => a + r.maxYen, 0);
    return { month, capYen: ws.monthlyCapYen, settledYen: settled, reservedYen: reserved, warn: ws.monthlyCapYen > 0 && settled + reserved >= ws.monthlyCapYen * 0.8 };
  }

  // ---------- 履歴・削除 ----------
  async auditLog(limit = 100) {
    return (await this.repo.list("audit_events", this.owner)).sort((a, b) => b.occurredAt.localeCompare(a.occurredAt)).slice(0, limit);
  }
  async deleteAccount(id: string) {
    const acc = await this.account(id);
    const pub = (await this.repo.list("posts", this.owner, { accountId: id, state: "publishing" })).length;
    if (pub) fail("conflict", "公開処理中の投稿があるため削除できません");
    await this.disconnect(id).catch(() => undefined);
    const scoped: (keyof Tables)[] = ["assignments", "experiments", "post_snapshots", "deliveries", "revisions", "posts", "account_daily", "sources", "media", "recommendations", "personas", "connections", "oauth_states"];
    for (const t of scoped) for (const r of await this.repo.list(t, this.owner, { accountId: id } as never)) await this.repo.remove(t, this.owner, (r as { id: string }).id);
    await this.repo.remove("accounts", this.owner, id);
    await this.audit("account.delete", acc.id);
  }

  /** 投稿＋現在の版（一覧表示用） */
  async board(accountId?: string) {
    const [posts, revs] = await Promise.all([this.posts(accountId ? { accountId } : {}), this.repo.list("revisions", this.owner, accountId ? { accountId } : undefined)]);
    const byKey = new Map(revs.map((r) => [r.postId + ":" + r.version, r]));
    return posts.map((p) => ({ post: p, revision: byKey.get(p.id + ":" + p.currentVersion) ?? null }));
  }

  // ---------- Threads 連携（OAuth） ----------
  /** 認可URLを返す。state は短命・一回限りで、接続先アカウントに紐付ける */
  async beginConnect(accountId: string, redirectUri = "/api/threads/callback") {
    await this.account(accountId);
    const oauth = this.c.adapters.oauth ?? fail("not_configured", "Threads連携の設定（アプリID・シークレット）が未設定です");
    const state = randomToken();
    await this.repo.insert("oauth_states", this.owner, { accountId, stateHash: await sha256Hex(state), expiresAt: new Date(this.c.clock.now().getTime() + 10 * 60_000).toISOString(), usedAt: null });
    await this.audit("connection.begin", accountId);
    return { url: oauth!.authorizeUrl(state, redirectUri) };
  }
  /** コールバック：state を照合・消費し、本人確認用のプロフィールを返す（紐付けは confirmConnect で確定） */
  async completeConnect(code: string, state: string, redirectUri = "/api/threads/callback") {
    const oauth = this.c.adapters.oauth ?? fail("not_configured", "Threads連携が未設定です");
    const hash = await sha256Hex(state);
    const st = (await this.repo.list("oauth_states", this.owner, { stateHash: hash }))[0];
    if (!st) fail("forbidden", "認可要求が見つかりません（state不一致）");
    if (st!.usedAt) fail("forbidden", "この認可要求は使用済みです");
    if (st!.expiresAt < this.now()) fail("forbidden", "認可要求の有効期限が切れました");
    const used = await this.repo.update("oauth_states", this.owner, st!.id, { usedAt: this.now() }, { usedAt: null });
    if (!used) fail("forbidden", "この認可要求は使用済みです");
    const tok = await oauth!.exchangeCode(code, redirectUri);
    const me = await this.c.adapters.provider.me({ accessToken: tok.accessToken, remoteUserId: tok.userId });
    if (me.id !== tok.userId) fail("forbidden", "認可先のIDが一致しません");
    const expiresAt = new Date(this.c.clock.now().getTime() + tok.expiresInSec * 1000).toISOString();
    const secretRef = await this.c.adapters.secrets.put(this.owner, { accessToken: tok.accessToken, remoteUserId: tok.userId, expiresAt });
    for (const old of await this.repo.list("connections", this.owner, { accountId: st!.accountId, connectionState: "pending" }))
      await this.repo.update("connections", this.owner, old.id, { connectionState: "revoked" });
    await this.repo.insert("connections", this.owner, { accountId: st!.accountId, secretRef, scopes: tok.scopes, expiresAt, connectionState: "pending", remoteId: me.id, username: me.username });
    await this.repo.update("accounts", this.owner, st!.accountId, { connectionState: "pending" });
    await this.audit("connection.callback", st!.accountId);
    return { accountId: st!.accountId, remoteId: me.id, username: me.username, scopes: tok.scopes };
  }
  /** 確認待ちの連携先（IDとユーザー名のみ。トークンは返さない） */
  async pendingConnection(accountId: string) {
    await this.account(accountId);
    const conn = (await this.repo.list("connections", this.owner, { accountId, connectionState: "pending" }))[0];
    return conn ? { remoteId: conn.remoteId ?? "", username: conn.username ?? "", scopes: conn.scopes } : null;
  }
  /** 本人が表示されたIDとユーザー名を確認して紐付けを確定 */
  async confirmConnect(accountId: string, remoteId: string) {
    const acc = await this.account(accountId);
    const conn = (await this.repo.list("connections", this.owner, { accountId, connectionState: "pending" }))[0];
    if (!conn || conn.remoteId !== remoteId) fail("conflict", "確認中の連携がありません");
    await this.repo.update("accounts", this.owner, accountId, { connectionState: "connected", remoteId: conn!.remoteId, handle: conn!.username, version: acc.version + 1 });
    await this.repo.update("connections", this.owner, conn!.id, { connectionState: "connected" });
    await this.audit("connection.confirm", accountId);
    return this.account(accountId);
  }

  /** 期限7日以内の認可を更新（失敗時は接続を expired にし、予約を保留する） */
  async refreshTokens(): Promise<number> {
    const oauth = this.c.adapters.oauth;
    if (!oauth) return 0;
    const soon = new Date(this.c.clock.now().getTime() + 7 * 86_400_000).toISOString();
    let n = 0;
    for (const conn of await this.repo.list("connections", this.owner, { connectionState: "connected" })) {
      if (!conn.expiresAt || conn.expiresAt > soon) continue;
      const cred = await this.c.adapters.secrets.get(this.owner, conn.secretRef);
      try {
        if (!cred || conn.expiresAt <= this.now()) throw new Error("expired");
        const r = await oauth.refresh(cred.accessToken);
        const expiresAt = new Date(this.c.clock.now().getTime() + r.expiresInSec * 1000).toISOString();
        const ref = await this.c.adapters.secrets.put(this.owner, { accessToken: r.accessToken, remoteUserId: cred.remoteUserId, expiresAt });
        await this.repo.update("connections", this.owner, conn.id, { secretRef: ref, expiresAt });
        await this.c.adapters.secrets.remove(this.owner, conn.secretRef);
        await this.audit("connection.refresh", conn.accountId);
        n++;
      } catch {
        await this.repo.update("connections", this.owner, conn.id, { connectionState: "expired" });
        await this.repo.update("accounts", this.owner, conn.accountId, { connectionState: "expired" });
        await this.audit("connection.expired", conn.accountId);
      }
    }
    return n;
  }

  // ---------- Lv.3 自動運用 ----------
  /**
   * Lv.3 を個別に有効化した媒体について、次の時間枠（約3時間以内・15分より先）に向けて
   * AI が案を1件作り、要確認がなければ自動承認して予約する。
   * - 全体停止・個別停止・予約送信OFF・未連携・AIオフのときは何もしない（費用も使わない）
   * - 1つの枠につき生成は1回まで（失敗・要確認でも同じ枠では作り直さない）
   * - 1回の定期実行で生成するのは全媒体で1件まで
   * - 予算は「全体予算」「媒体の月予算」「Lv.3 の許可予算」のうち最も厳しいものに従う
   * - 要確認（禁止語・類似・事実確認など）の案は自動承認せず、人の確認待ちに置く
   */
  async autopilot(): Promise<{ generated: number; scheduled: number; review: number; notes: string[] }> {
    const out = { generated: 0, scheduled: 0, review: 0, notes: [] as string[] };
    const ws = await this.workspace();
    if (!ws || ws.globalStop || !ws.aiTextEnabled || !this.c.adapters.text) return out;
    const now = this.c.clock.now();
    for (const acc of await this.accounts()) {
      if (out.generated >= 1) break;
      const g = acc.lv3Grant;
      if (!g || !can(acc, "auto_schedule") || acc.paused || !acc.autoSend || acc.connectionState !== "connected") continue;
      if (g.budgetYen <= 0) {
        out.notes.push(`${acc.name}：Lv.3 の予算が0円のため自動生成しません`);
        continue;
      }
      const posts = await this.repo.list("posts", this.owner, { accountId: acc.id });
      const taken = posts
        .filter((p) => ["scheduled", "publishing", "published", "unknown"].includes(p.state))
        .map((p) => p.scheduledAt ?? p.publishedAt)
        .filter((x): x is string => !!x);
      const cap = Math.min(g.dailyCap, acc.dailyCap);
      const gap = Math.max(acc.minIntervalMin, 1) * MIN;
      const slot = autoSlotCandidates({ now, slots: acc.slots, weekdays: acc.weekdays, hours: g.hours }).find((iso) => {
        const day = jstDate(iso);
        if (taken.filter((t) => jstDate(t) === day).length >= cap) return false;
        return !taken.some((t) => Math.abs(Date.parse(t) - Date.parse(iso)) < gap);
      });
      if (!slot) continue;
      const key = `auto-${acc.id}-${slot}`;
      if ((await this.repo.list("jobs", this.owner, { dedupeKey: "gen:" + key }))[0]) continue;
      const persona = await this.persona(acc.id);
      const since = new Date(now.getTime() - 30 * DAY).toISOString();
      const theme = pickAutoTheme(g.themes, persona.rules.themeRatios, posts.filter((p) => p.state !== "cancelled" && p.createdAt >= since).map((p) => p.theme));
      let job: Job;
      try {
        // 登録済みでまだ使っていない資料があれば、新しいものから2件まで渡す
        const fresh = (await this.sources(acc.id)).filter((s) => !s.used).slice(0, 2).map((s) => s.id);
        job = await this.generateDrafts({ accountId: acc.id, theme, sourceIds: fresh, memo: "", requestId: key }, { extraCapYen: g.budgetYen });
      } catch (e) {
        out.generated++;
        out.notes.push(`${acc.name}：${(e as Error).message}`);
        await this.audit("autopilot.skip", acc.id, null, { slot, reason: (e as Error).message.slice(0, 200) });
        continue;
      }
      out.generated++;
      type C = DraftCandidate & { checkFlags: Flag[]; duplicate: boolean };
      const cands = ((job.result as { candidates?: C[] } | null)?.candidates ?? []).filter((c) => !c.duplicate);
      // ORBIT の検査（禁止語・類似・未許可URL・出典必須など）は常に必須。AI の注記は許可設定で緩められる
      const clean = cands.find((c) => c.checkFlags.length === 0 && (g.allowAiFlags || c.flags.length === 0));
      const chosen = clean ?? cands[0];
      if (!chosen) {
        out.notes.push(`${acc.name}：使える案がありませんでした`);
        await this.audit("autopilot.skip", acc.id, null, { slot, reason: "no_candidate" });
        continue;
      }
      try {
        const created = await this.createPost({ accountId: acc.id, text: chosen.text, mediaId: null, alt: null, sourceIds: chosen.sourceIds, theme, requestId: "post-" + key });
        const post = created.post;
        if (!clean || post.state !== "draft") {
          out.review++;
          await this.repo.update("posts", this.owner, post.id, { reason: "自動運用：要確認の項目があるため、人の確認待ちです" });
          await this.audit("autopilot.review", post.id, post.currentVersion, { accountId: acc.id, slot, flags: [...(created.check?.flags ?? []), ...chosen.flags] });
          continue;
        }
        const approved = await this.approve(post.id, post.currentVersion, "auto");
        await this.schedule(approved.id, approved.currentVersion, slot);
        for (const sid of chosen.sourceIds) await this.repo.update("sources", this.owner, sid, { used: true });
        out.scheduled++;
        await this.audit("autopilot.schedule", post.id, post.currentVersion, { accountId: acc.id, slot, theme });
      } catch (e) {
        out.notes.push(`${acc.name}：${(e as Error).message}`);
        await this.audit("autopilot.skip", acc.id, null, { slot, reason: (e as Error).message.slice(0, 200) });
      }
    }
    return out;
  }

  /** Lv.4：この先の配分調整の見込み（いま判定したらどうなるか）。書き込みはしない */
  async adjustProposal(accountId: string) {
    const acc = await this.account(accountId);
    const persona = await this.persona(acc.id);
    const [posts, snaps] = await Promise.all([this.repo.list("posts", this.owner, { accountId: acc.id }), this.repo.list("post_snapshots", this.owner, { accountId: acc.id })]);
    const latest = latestSnapshots(snaps);
    const rows = posts
      .filter((p) => p.state === "published" && p.publishedAt)
      .map((p) => ({ theme: p.theme, publishedAt: p.publishedAt!, views: latest.get(p.id)?.views ?? null }));
    const ratios = persona.rules.themeRatios;
    const stats = themeStats(ratios.map((r) => r.theme), rows, this.c.clock.now());
    return proposeThemeAdjust(ratios, acc.lv3Grant?.themes ?? [], stats);
  }
  /** 直近7日に自動調整（取り消し含む）があれば、その推奨。週1回までの判定に使う */
  private async recentAutoAdjust(accountId: string) {
    const weekAgo = new Date(this.c.clock.now().getTime() - 7 * DAY).toISOString();
    return (await this.repo.list("recommendations", this.owner, { accountId }))
      .filter((r) => r.kind === "theme_ratio" && r.createdAt >= weekAgo)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0] ?? null;
  }
  /**
   * Lv.4 の自動調整。閲覧数の差が十分あるときだけ、許可テーマ内の配分を5ポイント動かす。
   * 週1回まで（取り消した週も数える）。変更はキャラ設定の新しい版として残り、元に戻せる。
   */
  async autoAdjust(): Promise<{ applied: number; notes: string[] }> {
    const out = { applied: 0, notes: [] as string[] };
    const ws = await this.workspace();
    if (!ws || ws.globalStop) return out;
    for (const acc of await this.accounts()) {
      if (!can(acc, "auto_adjust") || acc.paused) continue;
      if (await this.recentAutoAdjust(acc.id)) continue;
      const p = await this.adjustProposal(acc.id);
      if (!p.ok) continue;
      const persona = await this.persona(acc.id);
      const rec = await this.repo.insert("recommendations", this.owner, {
        accountId: acc.id, kind: "theme_ratio", reason: `Lv.4 自動調整：${p.reason}`,
        beforeJson: { themeRatios: persona.rules.themeRatios }, afterJson: { themeRatios: p.after }, appliedAt: null, revertedAt: null,
      });
      try {
        await this.applyRecommendation(rec.id, { auto: true });
        out.applied++;
        await this.audit("autoadjust.apply", rec.id, null, { accountId: acc.id, from: p.from, to: p.to });
      } catch (e) {
        out.notes.push(`${acc.name}：${(e as Error).message}`);
        await this.audit("autoadjust.skip", acc.id, null, { accountId: acc.id, reason: (e as Error).message.slice(0, 200) });
      }
    }
    return out;
  }

  /**
   * 今日の様子：アカウントごとの自動運用の状態と、AI費用の実績（今日・今月）。
   * 費用は帳簿（AI API）から集計。USD記録は 金額×レート で円換算し、旧来の円推計はそのまま足す。
   */
  async todayOverview() {
    const ws = await this.requireWorkspace();
    const now = this.c.clock.now();
    const nowIso = now.toISOString();
    const today = jstDate(now);
    const month = jstMonth(now);
    const accs = await this.accounts();
    const posts = await this.repo.list("posts", this.owner);
    const sources = await this.repo.list("sources", this.owner);
    const postAcc = new Map(posts.map((p) => [p.id, p.accountId]));
    const autoEvents = (await this.repo.list("audit_events", this.owner))
      .filter((e) => e.action.startsWith("autopilot."))
      .sort((a, b) => b.occurredAt.localeCompare(a.occurredAt));
    const eventAcc = (e: AuditEvent) => {
      const d = e.redactedDiff as { accountId?: unknown } | null;
      if (d && typeof d.accountId === "string") return d.accountId;
      return e.action === "autopilot.skip" ? e.target : postAcc.get(e.target) ?? null;
    };
    const costs = (await this.repo.list("ledger", this.owner))
      .filter((e) => e.kind === "cost" && e.medium === "AI API" && e.date.startsWith(month))
      .map((e) => {
        const usd = e.currency === "USD" ? Number(e.amount) : null;
        const yen = usd !== null ? usd * Number(e.rate ?? 0) : Number(e.yen ?? e.amount);
        return { accountId: e.accountId, date: e.date, usd, yen: Number.isFinite(yen) ? yen : 0, estimated: e.estimated };
      });
    const total = (list: typeof costs) => ({
      count: list.length,
      yen: round2(list.reduce((a, c) => a + c.yen, 0)),
      usd: list.some((c) => c.usd !== null) ? round4(list.reduce((a, c) => a + (c.usd ?? 0), 0)) : null,
      estimatedCount: list.filter((c) => c.estimated || c.usd === null).length,
    });
    const todayCosts = costs.filter((c) => c.date === today);
    const budget = await this.budgetStatus();
    const recs = await this.repo.list("recommendations", this.owner);
    const adjustOf = async (acc: Account) => {
      if (!can(acc, "auto_adjust")) return null;
      const last = recs
        .filter((r) => r.accountId === acc.id && r.kind === "theme_ratio" && r.reason.startsWith("Lv.4"))
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0];
      const weekAgo = new Date(now.getTime() - 7 * DAY).toISOString();
      const p = await this.adjustProposal(acc.id);
      const status = last && last.createdAt >= weekAgo
        ? `次の調整は ${jstDate(new Date(Date.parse(last.createdAt) + 7 * DAY))} 以降`
        : p.ok ? "次の判定で配分を調整する見込みです" : p.reason;
      return {
        status,
        stats: p.stats,
        last: last ? { id: last.id, at: last.createdAt, reason: last.reason.replace(/^Lv\.4 自動調整：/, ""), applied: !!last.appliedAt, reverted: !!last.revertedAt } : null,
      };
    };
    const adjusts = new Map<string, Awaited<ReturnType<typeof adjustOf>>>();
    for (const acc of accs) adjusts.set(acc.id, await adjustOf(acc));
    const rows = accs.map((acc) => {
      const mine = posts.filter((p) => p.accountId === acc.id);
      const blockers = this.c.adapters.text ? autoBlockers(ws, acc) : ["AI の APIキーを設定"];
      const last = autoEvents.find((e) => eventAcc(e) === acc.id);
      const d = (last?.redactedDiff ?? {}) as { slot?: unknown; reason?: unknown; theme?: unknown };
      const next = mine
        .filter((p) => p.state === "scheduled" && p.scheduledAt && p.scheduledAt > nowIso)
        .map((p) => p.scheduledAt!)
        .sort()[0] ?? null;
      return {
        accountId: acc.id,
        name: acc.name,
        level: acc.level,
        lv3: acc.level >= 3 && !!acc.lv3Grant,
        running: acc.level >= 3 && !!acc.lv3Grant && blockers.length === 0,
        blockers: acc.level >= 3 ? blockers : [],
        dailyCap: acc.lv3Grant ? Math.min(acc.lv3Grant.dailyCap, acc.dailyCap) : acc.dailyCap,
        publishedToday: mine.filter((p) => p.state === "published" && p.publishedAt && jstDate(p.publishedAt) === today).length,
        scheduledToday: mine.filter((p) => p.state === "scheduled" && p.scheduledAt && jstDate(p.scheduledAt) === today).length,
        nextAt: next,
        waiting: mine.filter((p) => (p.state === "review" || p.state === "draft") && (p.reason ?? "").startsWith("自動運用")).length,
        review: mine.filter((p) => p.state === "review").length,
        unusedSources: sources.filter((x) => x.accountId === acc.id && !x.used).length,
        lastAuto: last
          ? { action: last.action.slice("autopilot.".length) as "schedule" | "review" | "skip", at: last.occurredAt, slot: typeof d.slot === "string" ? d.slot : null, detail: typeof d.reason === "string" ? d.reason : typeof d.theme === "string" ? d.theme : null }
          : null,
        costTodayYen: round2(todayCosts.filter((c) => c.accountId === acc.id).reduce((a, c) => a + c.yen, 0)),
        costMonthYen: round2(costs.filter((c) => c.accountId === acc.id).reduce((a, c) => a + c.yen, 0)),
        adjust: adjusts.get(acc.id) ?? null,
      };
    });
    return { today, month, globalStop: ws.globalStop, accounts: rows, cost: { today: total(todayCosts), month: total(costs), capYen: ws.monthlyCapYen, budgetUsedYen: budget.settledYen + budget.reservedYen } };
  }

  // ---------- 定期処理（毎分） ----------
  async tick(workerId = "w-" + uuid().slice(0, 8)) {
    const out = await this.worker.runOwner(this.owner, workerId);
    const synced = await this.worker.syncMetrics(this.owner);
    // 自動運用の失敗で配信・同期の結果を失わない
    let auto: Awaited<ReturnType<OrbitService["autopilot"]>> | { error: string };
    try {
      auto = await this.autopilot();
    } catch (e) {
      auto = { error: (e as Error).message.slice(0, 200) };
    }
    // Lv.4 の配分調整は1時間に1回だけ判定する（週1回までの制限は autoAdjust 側）
    let adjust: Awaited<ReturnType<OrbitService["autoAdjust"]>> | { error: string } | null = null;
    if (jstParts(this.c.clock.now()).mm === 7) {
      try {
        adjust = await this.autoAdjust();
      } catch (e) {
        adjust = { error: (e as Error).message.slice(0, 200) };
      }
    }
    return { ...out, synced, auto, adjust };
  }
}

/** 正の値だけを比べて最小を返す（0・未設定は「上限なし」扱い） */
function minPositive(...xs: (number | undefined | null)[]): number | null {
  const v = xs.filter((x): x is number => typeof x === "number" && x > 0);
  return v.length ? Math.min(...v) : null;
}

export function randomToken(bytes = 32): string {
  const a = new Uint8Array(bytes);
  globalThis.crypto.getRandomValues(a);
  return Array.from(a, (b) => b.toString(16).padStart(2, "0")).join("");
}
export async function sha256Hex(s: string): Promise<string> {
  const d = await globalThis.crypto.subtle.digest("SHA-256", new TextEncoder().encode(s));
  return Array.from(new Uint8Array(d), (b) => b.toString(16).padStart(2, "0")).join("");
}

const SECRET_KEYS = /token|secret|password|code|state|authorization|text|body/i;
export function redact(o: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(o)) {
    if (SECRET_KEYS.test(k)) out[k] = "[redacted]";
    else if (typeof v === "string") out[k] = v.replace(/([?&](access_token|token|code|state|sig)=)[^&\s]+/gi, "$1[redacted]").slice(0, 200);
    else if (v && typeof v === "object" && !Array.isArray(v)) out[k] = redact(v as Record<string, unknown>);
    else out[k] = v;
  }
  return out;
}

export type { Flag };
export { latestSnapshots };
const round2 = (n: number) => Math.round(n * 100) / 100;
const round4 = (n: number) => Math.round(n * 10000) / 10000;

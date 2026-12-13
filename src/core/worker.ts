/**
 * 予約送信ワーカー（SPEC 03）。毎分起動。
 * - 投稿ID＋版に一意な送信記録を確保し、リースで排他
 * - コンテナ作成と公開の直前に、停止・所有者・認可先ID・承認版・時刻・上限を再確認
 * - 公開要求後に応答が途切れたら unknown。外部の履歴と照合できるまで再送しない
 * - 確実に未送信の一時障害のみ 1/5/15分で最大3回（期限と Retry-After 優先）
 */
import type { Delivery, Post } from "@/domain/types";
import { LEASE_MS, MAX_RETRIES, OVERDUE_LIMIT_MS, RETRY_DELAYS_MS } from "@/domain/schedule";
import { HOUR, jstDate, type Clock } from "@/domain/time";
import { normalizeText } from "@/domain/text";
import type { Repo } from "./repo";
import { ProviderError, type Adapters, type ProviderCredential } from "./providers";

export type HoldReason =
  | "stopped" | "account_paused" | "overdue" | "disconnected" | "auth_expired" | "account_mismatch"
  | "image_fetch_failed" | "not_approved" | "daily_cap" | "auto_send_off";

const REASON_TEXT: Record<string, string> = {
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
};

export interface TickResult {
  published: number;
  held: number;
  unknown: number;
  retried: number;
  skipped: number;
  publishCalls: number;
}

export class DeliveryWorker {
  /** 外部公開要求の回数（テスト・監視用） */
  publishCalls = 0;
  constructor(
    private repo: Repo,
    private a: Adapters,
    private clock: Clock,
  ) {}
  private now() {
    return this.clock.now().toISOString();
  }

  async runAll(workerId: string, limit = 50): Promise<TickResult> {
    const due = await this.repo.duePosts(this.now(), limit);
    const total: TickResult = { published: 0, held: 0, unknown: 0, retried: 0, skipped: 0, publishCalls: 0 };
    for (const d of due) {
      const r = await this.processPost(d.ownerId, d.postId, workerId);
      total[r]++;
    }
    total.publishCalls = this.publishCalls;
    return total;
  }

  async runOwner(ownerId: string, workerId: string): Promise<TickResult> {
    const now = this.now();
    const posts = await this.repo.list("posts", ownerId);
    const due = posts.filter(
      (p) => (p.state === "scheduled" && p.scheduledAt && p.scheduledAt <= now) || p.state === "publishing" || p.state === "unknown",
    );
    const total: TickResult = { published: 0, held: 0, unknown: 0, retried: 0, skipped: 0, publishCalls: 0 };
    for (const p of due) total[await this.processPost(ownerId, p.id, workerId)]++;
    total.publishCalls = this.publishCalls;
    return total;
  }

  private async hold(ownerId: string, post: Post, d: Delivery | null, reason: HoldReason | string, text?: string) {
    await this.repo.update("posts", ownerId, post.id, { state: "held", reason: text ?? REASON_TEXT[reason] ?? reason });
    if (d) await this.repo.update("deliveries", ownerId, d.id, { stage: d.stage === "publish_requested" ? "unknown" : "held", leaseOwner: null, leaseUntil: null, lastError: reason });
    return "held" as const;
  }
  private async release(ownerId: string, d: Delivery, patch: Partial<Delivery> = {}) {
    await this.repo.update("deliveries", ownerId, d.id, { ...patch, leaseOwner: null, leaseUntil: null });
  }

  /** 直前の再確認。問題があれば保留理由を返す */
  private async precheck(ownerId: string, post: Post): Promise<{ reason: HoldReason } | { cred: ProviderCredential; imageUrl: string | null; text: string; alt: string | null }> {
    const fresh = await this.repo.get("posts", ownerId, post.id);
    if (!fresh || fresh.ownerId !== ownerId) return { reason: "not_approved" };
    const ws = (await this.repo.list("workspaces", ownerId))[0];
    if (!ws || ws.globalStop) return { reason: "stopped" };
    const acc = await this.repo.get("accounts", ownerId, fresh.accountId);
    if (!acc || acc.ownerId !== ownerId) return { reason: "not_approved" };
    if (acc.paused) return { reason: "account_paused" };
    if (!acc.autoSend) return { reason: "auto_send_off" };
    if (acc.connectionState !== "connected" || !acc.remoteId) return { reason: acc.connectionState === "expired" ? "auth_expired" : "disconnected" };
    const rev = (await this.repo.list("revisions", ownerId, { postId: fresh.id, version: fresh.currentVersion }))[0];
    if (!rev || !rev.approvedAt || fresh.currentVersion !== post.currentVersion) return { reason: "not_approved" };
    if (fresh.state !== "scheduled" && fresh.state !== "publishing") return { reason: "not_approved" };
    if (!fresh.scheduledAt || this.clock.now().getTime() - Date.parse(fresh.scheduledAt) > OVERDUE_LIMIT_MS) return { reason: "overdue" };
    const today = jstDate(this.clock.now());
    const publishedToday = (await this.repo.list("posts", ownerId, { accountId: acc.id, state: "published" })).filter(
      (p) => p.publishedAt && jstDate(p.publishedAt) === today,
    ).length;
    if (publishedToday >= acc.dailyCap) return { reason: "daily_cap" };
    const conn = (await this.repo.list("connections", ownerId, { accountId: acc.id, connectionState: "connected" }))[0];
    if (!conn) return { reason: "disconnected" };
    if (conn.expiresAt && conn.expiresAt <= this.now()) return { reason: "auth_expired" };
    const secret = await this.a.secrets.get(ownerId, conn.secretRef);
    if (!secret) return { reason: "disconnected" };
    // 認可先IDの一致確認
    if (secret.remoteUserId !== acc.remoteId || conn.remoteId !== acc.remoteId) return { reason: "account_mismatch" };
    let imageUrl: string | null = null;
    if (rev.mediaId) {
      const m = await this.repo.get("media", ownerId, rev.mediaId);
      if (!m || m.accountId !== acc.id) return { reason: "image_fetch_failed" };
      try {
        imageUrl = await this.a.media.signedUrl(ownerId, m.objectKey, 3600);
      } catch {
        return { reason: "image_fetch_failed" };
      }
    }
    return { cred: { accessToken: secret.accessToken, remoteUserId: secret.remoteUserId }, imageUrl, text: rev.text, alt: rev.alt ?? null };
  }

  async processPost(ownerId: string, postId: string, workerId: string): Promise<keyof Omit<TickResult, "publishCalls">> {
    const post = await this.repo.get("posts", ownerId, postId);
    if (!post) return "skipped";
    const claim = await this.repo.claimDelivery(ownerId, postId, post.currentVersion, workerId, this.now(), LEASE_MS);
    if (!claim) return "skipped"; // 他ワーカーが処理中
    let d = claim.delivery;

    switch (d.stage) {
      case "published":
        await this.release(ownerId, d);
        return "skipped";
      case "held":
      case "failed":
        await this.release(ownerId, d);
        if (post.state === "scheduled") {
          // 保留・失敗後に本人が再予約した場合：新しい試行として扱う
          d = { ...d, stage: d.containerId ? "container_created" : "reserved" };
          await this.repo.update("deliveries", ownerId, d.id, { stage: d.stage, attempt: 0, nextAttemptAt: null, leaseOwner: workerId });
          break;
        }
        return "skipped";
      case "publish_requested":
        // 古いロックの回収：公開要求を出した可能性がある → unknown として照合
        await this.repo.update("deliveries", ownerId, d.id, { stage: "unknown" });
        d = { ...d, stage: "unknown" };
        return this.reconcile(ownerId, post, d);
      case "unknown":
        return this.reconcile(ownerId, post, d);
    }
    if (post.state !== "scheduled" && post.state !== "publishing") {
      await this.release(ownerId, d);
      return "skipped";
    }
    if (d.nextAttemptAt && d.nextAttemptAt > this.now()) {
      await this.release(ownerId, d);
      return "skipped";
    }

    const pre = await this.precheck(ownerId, post);
    if ("reason" in pre) return this.hold(ownerId, post, d, pre.reason);
    await this.repo.update("posts", ownerId, post.id, { state: "publishing" });

    try {
      if (d.stage === "reserved") {
        const { containerId } = await this.a.provider.createContainer(pre.cred, { text: pre.text, imageUrl: pre.imageUrl, alt: pre.alt });
        d = (await this.repo.update("deliveries", ownerId, d.id, { stage: "container_created", containerId }))!;
      }
      const status = await this.a.provider.containerStatus(pre.cred, d.containerId!);
      if (status === "PUBLISHED") {
        // 既に公開済み（同じコンテナの再公開はしない）→ 照合へ
        await this.repo.update("deliveries", ownerId, d.id, { stage: "unknown" });
        return this.reconcile(ownerId, post, { ...d, stage: "unknown" });
      }
      if (status === "IN_PROGRESS") {
        await this.release(ownerId, d, { nextAttemptAt: new Date(this.clock.now().getTime() + 30_000).toISOString() });
        return "retried";
      }
      if (status === "ERROR" || status === "EXPIRED") {
        if (pre.imageUrl) return this.hold(ownerId, post, d, "image_fetch_failed");
        await this.release(ownerId, d, { stage: "reserved", containerId: null });
        throw new ProviderError("transient_unsent", "コンテナが無効になりました");
      }
      // 公開直前にもう一度確認
      const pre2 = await this.precheck(ownerId, { ...post, state: "publishing" });
      if ("reason" in pre2) return this.hold(ownerId, post, d, pre2.reason);
      // 送信段階を先に記録してから公開要求（途切れたら unknown と判定できる）
      d = (await this.repo.update("deliveries", ownerId, d.id, { stage: "publish_requested", attempt: d.attempt + 1 }))!;
      this.publishCalls++;
      const { remoteId } = await this.a.provider.publish(pre2.cred, d.containerId!);
      await this.repo.update("deliveries", ownerId, d.id, { stage: "published", remoteId, leaseOwner: null, leaseUntil: null, lastError: null });
      await this.repo.update("posts", ownerId, post.id, { state: "published", publishedAt: this.now(), remotePostId: remoteId, reason: null });
      await this.repo.insert("audit_events", ownerId, { actor: "worker", action: "post.published", target: post.id, revision: post.currentVersion, redactedDiff: { remoteId }, traceId: workerId, occurredAt: this.now() });
      return "published";
    } catch (e) {
      return this.onError(ownerId, post, d, e);
    }
  }

  private async onError(ownerId: string, post: Post, d: Delivery, e: unknown): Promise<"held" | "unknown" | "retried"> {
    const err = e instanceof ProviderError ? e : new ProviderError(d.stage === "publish_requested" ? "ambiguous" : "transient_unsent", String((e as Error)?.message ?? e));
    if (err.kind === "ambiguous" || (d.stage === "publish_requested" && err.kind !== "transient_unsent")) {
      await this.repo.update("deliveries", ownerId, d.id, { stage: "unknown", lastError: err.message, leaseOwner: null, leaseUntil: null });
      await this.repo.update("posts", ownerId, post.id, { state: "unknown", reason: "公開要求後に応答が途切れました。外部の投稿履歴と照合するまで再送しません" });
      return "unknown";
    }
    if (err.kind === "auth") {
      await this.repo.update("accounts", ownerId, post.accountId, { connectionState: "expired" });
      return this.hold(ownerId, post, d, "auth_expired");
    }
    if (err.kind === "account_mismatch") return this.hold(ownerId, post, d, "account_mismatch");
    if (err.kind === "media") return this.hold(ownerId, post, d, "image_fetch_failed");
    if (err.kind === "permanent") {
      await this.repo.update("deliveries", ownerId, d.id, { stage: "failed", lastError: err.message, leaseOwner: null, leaseUntil: null });
      await this.repo.update("posts", ownerId, post.id, { state: "failed", reason: `送信できませんでした：${err.message}` });
      return "held";
    }
    // 確実に未送信の一時障害
    const attempt = d.attempt + (d.stage === "publish_requested" ? 0 : 1);
    if (attempt > MAX_RETRIES) {
      await this.repo.update("deliveries", ownerId, d.id, { stage: "failed", attempt, lastError: err.message, leaseOwner: null, leaseUntil: null });
      await this.repo.update("posts", ownerId, post.id, { state: "failed", reason: "一時障害が続いたため停止しました（最大3回）。再予約できます" });
      return "held";
    }
    const delay = Math.max(RETRY_DELAYS_MS[attempt - 1] ?? RETRY_DELAYS_MS.at(-1)!, err.retryAfterMs ?? 0);
    const next = this.clock.now().getTime() + delay;
    if (!post.scheduledAt || next - Date.parse(post.scheduledAt) > OVERDUE_LIMIT_MS) return this.hold(ownerId, post, d, "overdue");
    await this.repo.update("deliveries", ownerId, d.id, {
      stage: d.containerId ? "container_created" : "reserved", attempt, nextAttemptAt: new Date(next).toISOString(), lastError: err.message, leaseOwner: null, leaseUntil: null,
    });
    await this.repo.update("posts", ownerId, post.id, { state: "scheduled", reason: `一時障害のため再試行予定（${attempt}/${MAX_RETRIES}）` });
    return "retried";
  }

  /** unknown の照合：外部の投稿履歴に同じ本文があれば公開済みにする。見つからなければ再送せず保留のまま */
  private async reconcile(ownerId: string, post: Post, d: Delivery): Promise<"published" | "unknown"> {
    try {
      const acc = await this.repo.get("accounts", ownerId, post.accountId);
      const conn = acc && (await this.repo.list("connections", ownerId, { accountId: acc.id, connectionState: "connected" }))[0];
      const secret = conn && (await this.a.secrets.get(ownerId, conn.secretRef));
      const rev = (await this.repo.list("revisions", ownerId, { postId: post.id, version: d.version }))[0];
      if (secret && rev) {
        const since = new Date(Date.parse(post.scheduledAt ?? this.now()) - HOUR).toISOString();
        const recent = await this.a.provider.recentPosts({ accessToken: secret.accessToken, remoteUserId: secret.remoteUserId }, since);
        let hit = recent.find((r) => (d.remoteId && r.remoteId === d.remoteId) || normalizeText(r.text) === normalizeText(rev.text));
        if (!hit && d.containerId) {
          // コンテナの状態が PUBLISHED なら公開済みと判定（外部IDは履歴で後から補完）
          const st = await this.a.provider.containerStatus({ accessToken: secret.accessToken, remoteUserId: secret.remoteUserId }, d.containerId).catch(() => null);
          if (st === "PUBLISHED") hit = { remoteId: d.remoteId ?? "", text: rev.text, createdAt: this.now() };
        }
        if (hit) {
          await this.repo.update("deliveries", ownerId, d.id, { stage: "published", remoteId: hit.remoteId, leaseOwner: null, leaseUntil: null, lastError: null });
          await this.repo.update("posts", ownerId, post.id, { state: "published", publishedAt: hit.createdAt, remotePostId: hit.remoteId || null, reason: hit.remoteId ? null : "公開済み（コンテナ状態で確認。外部IDは未取得）" });
          return "published";
        }
      }
    } catch {
      // 照合できない場合も再送しない
    }
    await this.release(ownerId, d);
    if (post.state !== "unknown") await this.repo.update("posts", ownerId, post.id, { state: "unknown", reason: "公開要求後に応答が途切れました。外部の投稿履歴と照合するまで再送しません" });
    return "unknown";
  }

  /** 公開後 1/24/72時間の投稿指標、日次の媒体指標を同期 */
  async syncMetrics(ownerId: string): Promise<number> {
    let n = 0;
    const now = this.clock.now();
    const posts = (await this.repo.list("posts", ownerId, { state: "published" })).filter((p) => p.remotePostId && p.publishedAt);
    const snaps = await this.repo.list("post_snapshots", ownerId);
    const creds = new Map<string, ProviderCredential | null>();
    const credFor = async (accountId: string) => {
      if (creds.has(accountId)) return creds.get(accountId)!;
      const conn = (await this.repo.list("connections", ownerId, { accountId, connectionState: "connected" }))[0];
      const s = conn ? await this.a.secrets.get(ownerId, conn.secretRef) : null;
      const c = s ? { accessToken: s.accessToken, remoteUserId: s.remoteUserId } : null;
      creds.set(accountId, c);
      return c;
    };
    for (const p of posts) {
      const age = (now.getTime() - Date.parse(p.publishedAt!)) / HOUR;
      const mine = snaps.filter((s) => s.postId === p.id);
      const target = [72, 24, 1].find((h) => age >= h && !mine.some((s) => s.ageHours >= h));
      if (target === undefined) continue;
      const cred = await credFor(p.accountId);
      if (!cred) continue;
      try {
        const m = await this.a.provider.postMetrics(cred, p.remotePostId!);
        await this.repo.insert("post_snapshots", ownerId, { accountId: p.accountId, postId: p.id, observedAt: now.toISOString(), ageHours: Math.floor(age), ...m });
        n++;
      } catch {
        // 取得不能は欠測（NULL）のまま
      }
    }
    // 日次の媒体指標
    const accounts = (await this.repo.list("accounts", ownerId)).filter((a) => a.connectionState === "connected");
    const today = jstDate(now);
    for (const a of accounts) {
      const row = (await this.repo.list("account_daily", ownerId, { accountId: a.id, localDate: today }))[0];
      if (row && now.getTime() - Date.parse(row.syncedAt) < HOUR) continue;
      const cred = await credFor(a.id);
      if (!cred) continue;
      try {
        const m = await this.a.provider.accountMetrics(cred, today);
        if (row) await this.repo.update("account_daily", ownerId, row.id, { ...m, syncedAt: now.toISOString() });
        else await this.repo.insert("account_daily", ownerId, { accountId: a.id, localDate: today, ...m, syncedAt: now.toISOString() });
        n++;
      } catch {
        /* 欠測 */
      }
    }
    return n;
  }
}

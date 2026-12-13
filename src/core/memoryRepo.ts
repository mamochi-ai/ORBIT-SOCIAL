/**
 * メモリ実装。デモ（IndexedDBへスナップショット保存）とテストで使用。
 * 各メソッドは await を挟まず同期的に完了するため、単一スレッド上で原子的。
 */
import type { Delivery, NewRow, TableName, Tables } from "@/domain/types";
import { TABLES } from "@/domain/types";
import { uuid } from "@/domain/ids";
import { decideBudget } from "@/domain/budget";
import { OrbitError } from "@/domain/errors";
import type { BudgetReserveInput, BudgetReserveResult, ClaimResult, Filter, Repo } from "./repo";

export type Snapshot = { [K in TableName]: Tables[K][] };

/** 一意制約（DBのUNIQUEと同じ） */
const UNIQUE: Partial<Record<TableName, (row: never) => string | null>> = {
  deliveries: (r: Delivery) => `${r.postId}:${r.version}`,
  revisions: (r: Tables["revisions"]) => `${r.postId}:${r.version}`,
  sources: (r: Tables["sources"]) => `${r.accountId}:${r.guid}`,
  assignments: (r: Tables["assignments"]) => `${r.experimentId}:${r.postId}`,
  reservations: (r: Tables["reservations"]) => r.jobId,
  personas: (r: Tables["personas"]) => `${r.accountId}:${r.version}`,
  account_daily: (r: Tables["account_daily"]) => `${r.accountId}:${r.localDate}`,
  jobs: (r: Tables["jobs"]) => r.dedupeKey,
  oauth_states: (r: Tables["oauth_states"]) => r.stateHash,
};
/** 所有者を跨ぐ一意制約（接続済みの provider+remote_id） */
const GLOBAL_UNIQUE: Partial<Record<TableName, (row: never) => string | null>> = {
  accounts: (r: Tables["accounts"]) => (r.remoteId && r.connectionState === "connected" ? `${r.provider}:${r.remoteId}` : null),
};

/** account_id を持つ表は、同じ所有者のアカウントのみ参照可（複合外部キー相当） */
const ACCOUNT_SCOPED: TableName[] = [
  "personas", "connections", "sources", "media", "posts", "revisions", "deliveries", "account_daily",
  "post_snapshots", "experiments", "assignments", "recommendations", "oauth_states",
];

export class MemoryRepo implements Repo {
  data: { [K in TableName]: Map<string, Tables[K]> };
  constructor(
    snapshot?: Partial<Snapshot>,
    private clock: () => string = () => new Date().toISOString(),
  ) {
    this.data = Object.fromEntries(TABLES.map((t) => [t, new Map()])) as MemoryRepo["data"];
    if (snapshot) this.load(snapshot);
  }
  load(s: Partial<Snapshot>) {
    for (const t of TABLES) {
      const m = new Map<string, never>();
      for (const r of (s[t] ?? []) as { id: string }[]) m.set(r.id, r as never);
      (this.data as Record<string, Map<string, unknown>>)[t] = m;
    }
  }
  snapshot(): Snapshot {
    return Object.fromEntries(TABLES.map((t) => [t, [...this.data[t].values()]])) as Snapshot;
  }
  private table<K extends TableName>(t: K): Map<string, Tables[K]> {
    return this.data[t];
  }
  private matches<T>(row: T, filter?: Filter<T>) {
    if (!filter) return true;
    return Object.entries(filter).every(([k, v]) => v === undefined || (row as Record<string, unknown>)[k] === v);
  }
  private checkUnique<K extends TableName>(t: K, row: Tables[K], ownerId: string) {
    const key = UNIQUE[t] as ((r: Tables[K]) => string | null) | undefined;
    if (key) {
      const k = key(row);
      for (const r of this.table(t).values())
        if (r.id !== row.id && r.ownerId === ownerId && k !== null && key(r) === k)
          throw new OrbitError("conflict", `一意制約違反: ${t}`);
    }
    const g = GLOBAL_UNIQUE[t] as ((r: Tables[K]) => string | null) | undefined;
    if (g) {
      const k = g(row);
      if (k) for (const r of this.table(t).values()) if (r.id !== row.id && g(r) === k) throw new OrbitError("conflict", "このThreadsアカウントは既に接続されています");
    }
  }
  private checkAccountRef(t: TableName, ownerId: string, row: Record<string, unknown>) {
    if (!ACCOUNT_SCOPED.includes(t) && row.accountId == null) return;
    const accId = row.accountId as string | null | undefined;
    if (accId == null) return;
    const acc = this.data.accounts.get(accId);
    if (!acc || acc.ownerId !== ownerId) throw new OrbitError("forbidden", "別所有者のアカウントは参照できません");
  }

  async get<K extends TableName>(t: K, ownerId: string, id: string) {
    const r = this.table(t).get(id);
    return r && r.ownerId === ownerId ? structuredClone(r) : null;
  }
  async list<K extends TableName>(t: K, ownerId: string, filter?: Filter<Tables[K]>) {
    const out: Tables[K][] = [];
    for (const r of this.table(t).values()) if (r.ownerId === ownerId && this.matches(r, filter)) out.push(structuredClone(r));
    return out;
  }
  async insert<K extends TableName>(t: K, ownerId: string, row: NewRow<Tables[K]>) {
    const ts = this.clock();
    const full = { ...row, id: row.id ?? uuid(), ownerId, createdAt: ts, updatedAt: ts } as unknown as Tables[K];
    this.checkAccountRef(t, ownerId, full as unknown as Record<string, unknown>);
    this.checkUnique(t, full, ownerId);
    this.table(t).set(full.id, full);
    return structuredClone(full);
  }
  async update<K extends TableName>(t: K, ownerId: string, id: string, patch: Partial<Tables[K]>, expect?: Filter<Tables[K]>) {
    const cur = this.table(t).get(id);
    if (!cur || cur.ownerId !== ownerId) return null;
    if (!this.matches(cur, expect)) return null;
    const { id: _i, ownerId: _o, createdAt: _c, ...rest } = patch as Record<string, unknown>;
    const next = { ...cur, ...rest, updatedAt: this.clock() } as Tables[K];
    this.checkAccountRef(t, ownerId, next as unknown as Record<string, unknown>);
    this.checkUnique(t, next, ownerId);
    this.table(t).set(id, next);
    return structuredClone(next);
  }
  async remove<K extends TableName>(t: K, ownerId: string, id: string) {
    const cur = this.table(t).get(id);
    if (cur && cur.ownerId === ownerId) this.table(t).delete(id);
  }
  async duePosts(now: string, limit: number) {
    const out: { ownerId: string; postId: string }[] = [];
    for (const p of this.data.posts.values())
      if (p.state === "scheduled" && p.scheduledAt && p.scheduledAt <= now) out.push({ ownerId: p.ownerId, postId: p.id });
    // unknown / 再試行待ちの publishing も照合・再試行のため返す
    for (const d of this.data.deliveries.values())
      if ((d.stage === "unknown" || (d.nextAttemptAt && d.nextAttemptAt <= now && d.stage === "reserved")) && !out.some((o) => o.postId === d.postId))
        out.push({ ownerId: d.ownerId, postId: d.postId });
    return out.slice(0, limit);
  }
  async claimDelivery(ownerId: string, postId: string, version: number, workerId: string, now: string, leaseMs: number): Promise<ClaimResult | null> {
    const post = this.data.posts.get(postId);
    if (!post || post.ownerId !== ownerId) return null;
    let d = [...this.data.deliveries.values()].find((x) => x.postId === postId && x.version === version);
    const leaseUntil = new Date(Date.parse(now) + leaseMs).toISOString();
    if (!d) {
      d = {
        id: uuid(), ownerId, accountId: post.accountId, postId, version, stage: "reserved", containerId: null, remoteId: null,
        attempt: 0, leaseUntil, leaseOwner: workerId, nextAttemptAt: null, lastError: null, createdAt: now, updatedAt: now,
      };
      this.data.deliveries.set(d.id, d);
      return { delivery: structuredClone(d), created: true };
    }
    if (d.leaseOwner && d.leaseOwner !== workerId && d.leaseUntil && d.leaseUntil > now) return null;
    d = { ...d, leaseOwner: workerId, leaseUntil, updatedAt: now };
    this.data.deliveries.set(d.id, d);
    return { delivery: structuredClone(d), created: false };
  }
  async reserveBudget(i: BudgetReserveInput): Promise<BudgetReserveResult> {
    const res = [...this.data.reservations.values()].filter((r) => r.ownerId === i.ownerId && r.month === i.month);
    if (res.some((r) => r.jobId === i.jobId)) return { ok: false, reason: "duplicate" };
    const sum = (rs: typeof res, st: string) => rs.filter((r) => r.state === st).reduce((a, r) => a + r.maxYen, 0);
    const states = [{ capYen: i.globalCapYen, settledYen: sum(res, "settled"), reservedYen: sum(res, "reserved") }];
    if (i.accountId && i.accountCapYen !== null) {
      const ar = res.filter((r) => r.accountId === i.accountId);
      states.push({ capYen: i.accountCapYen, settledYen: sum(ar, "settled"), reservedYen: sum(ar, "reserved") });
    }
    const d = decideBudget(states, i.maxYen);
    if (!d.ok) return { ok: false, reason: d.reason };
    const ts = this.clock();
    const id = uuid();
    this.data.reservations.set(id, { id, ownerId: i.ownerId, accountId: i.accountId, jobId: i.jobId, maxYen: i.maxYen, month: i.month, state: "reserved", createdAt: ts, updatedAt: ts });
    return { ok: true, warn: d.warn, reservationId: id };
  }
  async allOwners() {
    return [...new Set([...this.data.workspaces.values()].map((w) => w.ownerId))];
  }
}

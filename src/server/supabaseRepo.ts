/** Postgres（Supabase）実装。キャメル⇔スネークを変換し、原子的操作は SQL 関数で行う。 */
import type { SupabaseClient } from "@supabase/supabase-js";
import type { NewRow, TableName, Tables } from "@/domain/types";
import { OrbitError } from "@/domain/errors";
import type { BudgetReserveInput, BudgetReserveResult, ClaimResult, Filter, Repo } from "@/core/repo";

const snake = (s: string) => s.replace(/[A-Z]/g, (c) => "_" + c.toLowerCase());
const camel = (s: string) => s.replace(/_([a-z])/g, (_, c: string) => c.toUpperCase());
/** decimal を文字列で保持する列 */
const DECIMAL_COLS = new Set(["amount", "rate", "yen"]);
const NUMERIC_NUMBER_COLS = new Set(["max_yen"]);

export function toRow(o: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(o)) if (v !== undefined) out[snake(k)] = v;
  return out;
}
export function fromRow<T>(r: Record<string, unknown>): T {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(r)) {
    let val = v;
    if (DECIMAL_COLS.has(k) && v !== null && v !== undefined) val = String(v);
    if (NUMERIC_NUMBER_COLS.has(k) && v !== null) val = Number(v);
    if ((k.endsWith("_at") || k === "expires_at") && typeof v === "string") val = new Date(v).toISOString();
    out[camel(k)] = val;
  }
  return out as T;
}
function mapError(e: { code?: string; message: string }): never {
  if (e.code === "23505") throw new OrbitError("conflict", "一意制約に違反しました");
  if (e.code === "23503") throw new OrbitError("forbidden", "参照先が存在しないか、別所有者のデータです");
  if (e.code === "23514") throw new OrbitError("validation", "入力値が制約に違反しています");
  throw new OrbitError("internal", "データベースエラー", true);
}

export class SupabaseRepo implements Repo {
  constructor(private sb: SupabaseClient) {}

  async get<K extends TableName>(t: K, ownerId: string, id: string) {
    const { data, error } = await this.sb.from(t).select("*").eq("owner_id", ownerId).eq("id", id).maybeSingle();
    if (error) mapError(error);
    return data ? fromRow<Tables[K]>(data) : null;
  }
  async list<K extends TableName>(t: K, ownerId: string, filter?: Filter<Tables[K]>) {
    let q = this.sb.from(t).select("*").eq("owner_id", ownerId);
    for (const [k, v] of Object.entries(toRow((filter ?? {}) as Record<string, unknown>))) q = v === null ? q.is(k, null) : q.eq(k, v as string);
    const { data, error } = await q.limit(10000);
    if (error) mapError(error);
    return (data ?? []).map((r) => fromRow<Tables[K]>(r));
  }
  async insert<K extends TableName>(t: K, ownerId: string, row: NewRow<Tables[K]>) {
    const { data, error } = await this.sb.from(t).insert({ ...toRow(row as Record<string, unknown>), owner_id: ownerId }).select("*").single();
    if (error) mapError(error);
    return fromRow<Tables[K]>(data!);
  }
  async update<K extends TableName>(t: K, ownerId: string, id: string, patch: Partial<Tables[K]>, expect?: Filter<Tables[K]>) {
    const { id: _i, ownerId: _o, createdAt: _c, updatedAt: _u, ...rest } = patch as Record<string, unknown>;
    let q = this.sb.from(t).update(toRow(rest)).eq("owner_id", ownerId).eq("id", id);
    for (const [k, v] of Object.entries(toRow((expect ?? {}) as Record<string, unknown>))) q = v === null ? q.is(k, null) : q.eq(k, v as string);
    const { data, error } = await q.select("*").maybeSingle();
    if (error) mapError(error);
    return data ? fromRow<Tables[K]>(data) : null;
  }
  async remove<K extends TableName>(t: K, ownerId: string, id: string) {
    const { error } = await this.sb.from(t).delete().eq("owner_id", ownerId).eq("id", id);
    if (error) mapError(error);
  }
  async duePosts(now: string, limit: number) {
    const { data, error } = await this.sb.rpc("orbit_due_posts", { p_now: now, p_limit: limit });
    if (error) mapError(error);
    return ((data ?? []) as { owner_id: string; post_id: string }[]).map((r) => ({ ownerId: r.owner_id, postId: r.post_id }));
  }
  async claimDelivery(ownerId: string, postId: string, version: number, workerId: string, now: string, leaseMs: number): Promise<ClaimResult | null> {
    const { data, error } = await this.sb.rpc("orbit_claim_delivery", { p_owner: ownerId, p_post: postId, p_version: version, p_worker: workerId, p_now: now, p_lease_ms: leaseMs });
    if (error) mapError(error);
    const row = (data as { delivery: Record<string, unknown>; created: boolean }[] | null)?.[0];
    return row ? { delivery: fromRow(row.delivery), created: row.created } : null;
  }
  async reserveBudget(i: BudgetReserveInput): Promise<BudgetReserveResult> {
    const { data, error } = await this.sb.rpc("orbit_reserve_budget", {
      p_owner: i.ownerId, p_account: i.accountId, p_job: i.jobId, p_max: i.maxYen < 0 ? null : i.maxYen, p_month: i.month, p_global_cap: i.globalCapYen, p_account_cap: i.accountCapYen,
    });
    if (error) mapError(error);
    return data as BudgetReserveResult;
  }
  async allOwners() {
    const { data, error } = await this.sb.from("workspaces").select("owner_id");
    if (error) mapError(error);
    return (data ?? []).map((r) => r.owner_id as string);
  }
}

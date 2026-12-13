/**
 * 永続化の抽象。デモ（MemoryRepo＋IndexedDB）と本番（SupabaseRepo/Postgres）が同じ契約を満たす。
 * すべての読み書きは ownerId で絞る（入力の owner_id は信用しない）。
 */
import type { Base, Delivery, NewRow, TableName, Tables } from "@/domain/types";

export type Filter<T> = Partial<{ [K in keyof T]: T[K] }>;

export interface ClaimResult {
  delivery: Delivery;
  /** 新規に確保した送信記録か（既存の再取得か） */
  created: boolean;
}

export interface BudgetReserveInput {
  ownerId: string;
  accountId: string | null;
  jobId: string;
  maxYen: number;
  month: string;
  globalCapYen: number;
  accountCapYen: number | null;
}
export type BudgetReserveResult =
  | { ok: true; warn: boolean; reservationId: string }
  | { ok: false; reason: "cap_zero" | "exceeded" | "unknown_price" | "duplicate" };

export interface Repo {
  get<K extends TableName>(table: K, ownerId: string, id: string): Promise<Tables[K] | null>;
  list<K extends TableName>(table: K, ownerId: string, filter?: Filter<Tables[K]>): Promise<Tables[K][]>;
  insert<K extends TableName>(table: K, ownerId: string, row: NewRow<Tables[K]>): Promise<Tables[K]>;
  /** expect に一致した場合のみ更新（楽観ロック）。不一致は null。 */
  update<K extends TableName>(
    table: K,
    ownerId: string,
    id: string,
    patch: Partial<Tables[K]>,
    expect?: Filter<Tables[K]>,
  ): Promise<Tables[K] | null>;
  remove<K extends TableName>(table: K, ownerId: string, id: string): Promise<void>;

  /** 全所有者横断：期限到来の予約投稿ID（ワーカー用、サーバー権限） */
  duePosts(now: string, limit: number): Promise<{ ownerId: string; postId: string }[]>;
  /**
   * 投稿ID＋版に一意な送信記録を確保し、リース（ロック）を取得する。
   * 他ワーカーが有効なリースを持つ場合は null。DBではトランザクション＋行ロックで実装。
   */
  claimDelivery(ownerId: string, postId: string, version: number, workerId: string, now: string, leaseMs: number): Promise<ClaimResult | null>;
  /** 確定額＋予約済み見積＋今回の最大見積を全体・媒体別で原子的に検査し、予約を作る */
  reserveBudget(input: BudgetReserveInput): Promise<BudgetReserveResult>;
  /** 全所有者のワークスペース（ワーカー用） */
  allOwners(): Promise<string[]>;
}

export const now = () => new Date().toISOString();
export type { Base };

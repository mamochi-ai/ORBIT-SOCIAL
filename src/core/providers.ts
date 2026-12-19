/** 外部サービスのアダプター契約。本番実装は src/server/adapters、デモ実装は src/demo/fakes。 */
import type { Usage } from "@/domain/pricing";

export type ProviderErrorKind =
  | "auth" // 認可切れ・失効
  | "account_mismatch" // 認可先IDが一致しない
  | "media" // 画像取得・処理失敗
  | "transient_unsent" // 確実に未送信の一時障害（再試行可）
  | "ambiguous" // 送信後に応答が途切れた（unknown）
  | "permanent"; // 仕様違反など

export class ProviderError extends Error {
  constructor(
    public kind: ProviderErrorKind,
    message: string,
    public retryAfterMs: number | null = null,
  ) {
    super(message);
    this.name = "ProviderError";
  }
}

export interface ProviderCredential {
  accessToken: string;
  remoteUserId: string;
}

export interface PublishInput {
  text: string;
  imageUrl: string | null; // 期限付きHTTPS URL
  alt: string | null;
}
export interface RemotePost {
  remoteId: string;
  text: string;
  createdAt: string;
}
export interface PostMetrics {
  views: number | null;
  likes: number | null;
  replies: number | null;
  reposts: number | null;
  quotes: number | null;
}

export interface PublishProvider {
  readonly id: "threads";
  me(cred: ProviderCredential): Promise<{ id: string; username: string }>;
  createContainer(cred: ProviderCredential, input: PublishInput): Promise<{ containerId: string }>;
  containerStatus(cred: ProviderCredential, containerId: string): Promise<"FINISHED" | "IN_PROGRESS" | "ERROR" | "EXPIRED" | "PUBLISHED">;
  publish(cred: ProviderCredential, containerId: string): Promise<{ remoteId: string }>;
  /** 照合用：直近の公開投稿 */
  recentPosts(cred: ProviderCredential, sinceIso: string): Promise<RemotePost[]>;
  postMetrics(cred: ProviderCredential, remoteId: string): Promise<PostMetrics>;
  accountMetrics(cred: ProviderCredential, date: string): Promise<{ followers: number | null; views: number | null }>;
}

export interface OAuthProvider {
  authorizeUrl(state: string, redirectUri: string): string;
  exchangeCode(code: string, redirectUri: string): Promise<{ accessToken: string; expiresInSec: number; userId: string; scopes: string[] }>;
  refresh(accessToken: string): Promise<{ accessToken: string; expiresInSec: number }>;
}

/** 認証情報はサーバー専用の秘密領域に保存。DBには参照(secret_ref)のみ。 */
export interface SecretStore {
  put(ownerId: string, value: ProviderCredential & { expiresAt: string | null }): Promise<string>;
  get(ownerId: string, secretRef: string): Promise<(ProviderCredential & { expiresAt: string | null }) | null>;
  remove(ownerId: string, secretRef: string): Promise<void>;
}

export interface TextGenerator {
  readonly label: string;
  /** 1回の最大見積（円）。単価不明なら null → 保留 */
  maxEstimateYen(): number | null;
  /** usage があれば実費（トークン数×単価）、無ければ costYen は設定単価による推計 */
  generate(prompt: { system: string; user: string }): Promise<{ raw: string; costYen: number; usage?: Usage }>;
}
export interface ImageGenerator {
  readonly label: string;
  maxEstimateYen(): number | null;
  generate(brief: string, style: string): Promise<{ bytes: Uint8Array; mime: string; costYen: number }>;
}

export interface MediaStore {
  put(ownerId: string, bytes: Uint8Array, mime: string): Promise<{ objectKey: string; sha256: string }>;
  /** 外部取得用の期限付きURL（処理時間を満たす長さ） */
  signedUrl(ownerId: string, objectKey: string, ttlSec: number): Promise<string>;
  publicPreviewUrl(ownerId: string, objectKey: string): Promise<string>;
}

export interface FeedFetcher {
  fetch(url: string): Promise<string>;
}

/** 資料URLのページ取得（許可ホストのみ） */
export interface PageFetcher {
  fetch(url: string, allowedHosts: string[]): Promise<{ finalUrl: string; html: string }>;
}

export interface Adapters {
  provider: PublishProvider;
  oauth: OAuthProvider | null;
  secrets: SecretStore;
  text: TextGenerator | null;
  image: ImageGenerator | null;
  media: MediaStore;
  feed: FeedFetcher | null;
  page?: PageFetcher | null;
}

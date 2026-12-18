/** ORBIT SOCIAL ドメイン型。デモ（IndexedDB）と本番（Postgres）で共通。 */

export type Mode = "demo" | "production";
export type ProviderId = "threads";
export type Level = 1 | 2 | 3 | 4;
export type ConnectionState = "unconnected" | "pending" | "connected" | "expired" | "revoked";

export type PostState =
  | "draft"
  | "review"
  | "approved"
  | "scheduled"
  | "publishing"
  | "published"
  | "held"
  | "unknown"
  | "failed"
  | "cancelled";

export interface Base {
  id: string;
  ownerId: string;
  createdAt: string;
  updatedAt: string;
}

export interface Workspace extends Base {
  mode: Mode;
  globalStop: boolean;
  stopReason: string | null;
  timezone: string;
  monthlyCapYen: number;
  aiTextEnabled: boolean;
  aiImageEnabled: boolean;
  onboarded: boolean;
  version: number;
}

export interface ThemeRatio {
  theme: string;
  pct: number;
}

export interface PersonaRules {
  schemaVersion: 1;
  audience: string;
  tone: string;
  endings: string;
  bannedWords: string[];
  avoid: string;
  imageStyle: string;
  assetIds: string[];
  cta: string;
  pillars: string[];
  themeRatios: ThemeRatio[];
  allowedUrls: string[];
  imagePolicy: "always" | "sometimes" | "never";
  needsSource: boolean;
}

export interface Lv3Grant {
  themes: string[];
  dailyCap: number;
  budgetYen: number;
  hours: { from: string; to: string };
  grantedAt: string;
  /** AI の注記（flags）があっても自動承認する。禁止語・類似・未許可URL・出典必須など ORBIT の検査は常に有効 */
  allowAiFlags?: boolean;
}

export interface Account extends Base {
  slug: string;
  name: string;
  avatar: string; // 素材ID
  provider: ProviderId;
  remoteId: string | null;
  handle: string | null;
  connectionState: ConnectionState;
  mode: Mode;
  paused: boolean;
  level: Level;
  autoSend: boolean; // 予約送信スイッチ
  lv3Grant: Lv3Grant | null;
  dailyCap: number;
  minIntervalMin: number;
  slots: string[]; // "07:30"
  weekdays: number[]; // 0=日
  monthlyCapYen: number;
  personaVersion: number;
  noteRssUrl: string | null;
  version: number;
}

export interface Persona extends Base {
  accountId: string;
  version: number;
  rules: PersonaRules;
  promptVersion: string;
  sampleText: string | null;
}

export interface Connection extends Base {
  accountId: string;
  secretRef: string;
  scopes: string[];
  expiresAt: string | null;
  connectionState: ConnectionState;
  remoteId: string | null;
  username: string | null;
}

export interface Source extends Base {
  accountId: string;
  canonicalUrl: string;
  guid: string;
  title: string;
  excerpt: string;
  checkedAt: string;
  used: boolean;
}

export interface Media extends Base {
  accountId: string;
  objectKey: string;
  mime: string;
  sha256: string;
  rights: "owned" | "licensed" | "generated" | "unknown";
  alt: string;
  generated: boolean;
  label: string;
}

export interface Post extends Base {
  accountId: string;
  state: PostState;
  currentVersion: number;
  scheduledAt: string | null;
  publishedAt: string | null;
  remotePostId: string | null;
  reason: string | null; // 保留・失敗理由
  flags: string[];
  theme: string | null;
  experimentArm: string | null;
  version: number; // 楽観ロック
}

export interface Revision extends Base {
  accountId: string;
  postId: string;
  version: number;
  text: string;
  mediaId: string | null;
  alt: string | null;
  sourceIds: string[];
  contentHash: string;
  approvedBy: string | null;
  approvedAt: string | null;
  approvalMethod: "manual" | "auto" | null;
  rulesVersion: number | null;
}

export type DeliveryStage =
  | "reserved"
  | "container_created"
  | "publish_requested"
  | "published"
  | "unknown"
  | "failed"
  | "held";

export interface Delivery extends Base {
  accountId: string;
  postId: string;
  version: number;
  stage: DeliveryStage;
  containerId: string | null;
  remoteId: string | null;
  attempt: number;
  leaseUntil: string | null;
  leaseOwner: string | null;
  nextAttemptAt: string | null;
  lastError: string | null;
}

export type JobKind = "publish" | "sync" | "refresh_auth" | "weekly_pitch" | "generate" | "rss";
export interface Job extends Base {
  accountId: string | null;
  kind: JobKind;
  dedupeKey: string;
  runAt: string;
  status: "queued" | "running" | "done" | "held" | "failed";
  payload: Record<string, unknown>;
  result: Record<string, unknown> | null;
}

export interface AccountDaily extends Base {
  accountId: string;
  localDate: string; // YYYY-MM-DD (JST)
  followers: number | null;
  views: number | null;
  syncedAt: string;
}

export interface PostSnapshot extends Base {
  accountId: string;
  postId: string;
  observedAt: string;
  ageHours: number;
  views: number | null;
  likes: number | null;
  replies: number | null;
  reposts: number | null;
  quotes: number | null;
}

export interface Experiment extends Base {
  accountId: string;
  hypothesis: string;
  variable: string; // 変更する1要素
  metric: "reaction_rate_24h";
  startAt: string;
  endAt: string;
  minN: number;
  status: "running" | "held" | "done" | "applied" | "reverted";
  config: { arms: [string, string] };
}

export interface Assignment extends Base {
  accountId: string;
  experimentId: string;
  postId: string;
  arm: string;
}

export interface Pitch extends Base {
  week: string;
  topic: string;
  audience: string;
  evidence: { url: string; checkedAt: string; note: string }[];
  sustainability: string;
  effort: string;
  monetization: string;
  risks: string;
  samples: string[];
  researched: boolean;
  decision: "pending" | "adopted" | "held" | "rejected";
  createdAccountId: string | null;
}

export interface Recommendation extends Base {
  accountId: string;
  reason: string;
  kind: "theme_ratio" | "slot" | "idea";
  beforeJson: Record<string, unknown>;
  afterJson: Record<string, unknown>;
  appliedAt: string | null;
  revertedAt: string | null;
}

export interface LedgerEntry extends Base {
  accountId: string | null;
  kind: "revenue" | "cost";
  date: string; // YYYY-MM-DD
  medium: string;
  amount: string; // decimal 文字列
  currency: string;
  rate: string | null; // 円換算レート
  yen: string | null;
  estimated: boolean;
  externalRef: string | null;
  jobId: string | null;
  memo: string;
}

export interface Reservation extends Base {
  accountId: string | null;
  jobId: string;
  maxYen: number;
  month: string; // YYYY-MM (JST)
  state: "reserved" | "settled" | "released";
}

export interface AuditEvent extends Base {
  actor: string;
  action: string;
  target: string;
  revision: number | null;
  redactedDiff: Record<string, unknown> | null;
  traceId: string;
  occurredAt: string;
}

export interface OAuthState extends Base {
  accountId: string;
  stateHash: string;
  expiresAt: string;
  usedAt: string | null;
}

export interface Tables {
  workspaces: Workspace;
  accounts: Account;
  personas: Persona;
  connections: Connection;
  sources: Source;
  media: Media;
  posts: Post;
  revisions: Revision;
  deliveries: Delivery;
  jobs: Job;
  account_daily: AccountDaily;
  post_snapshots: PostSnapshot;
  experiments: Experiment;
  assignments: Assignment;
  pitches: Pitch;
  recommendations: Recommendation;
  ledger: LedgerEntry;
  reservations: Reservation;
  audit_events: AuditEvent;
  oauth_states: OAuthState;
}
export type TableName = keyof Tables;
export const TABLES: TableName[] = [
  "workspaces", "accounts", "personas", "connections", "sources", "media", "posts", "revisions",
  "deliveries", "jobs", "account_daily", "post_snapshots", "experiments", "assignments", "pitches",
  "recommendations", "ledger", "reservations", "audit_events", "oauth_states",
];

export type NewRow<T extends Base> = Omit<T, "id" | "ownerId" | "createdAt" | "updatedAt"> & { id?: string };

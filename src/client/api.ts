/** UIが使うAPI。デモはブラウザ内のサービスを直接呼び、本番は /api を呼ぶ。 */
import type { OrbitService } from "@/core/service";
import type { Mode } from "@/domain/types";
import type { InjectedFailure } from "@/demo/fakes";

export type ApiMethod =
  | "workspace" | "setupWorkspace" | "updateSettings" | "accounts" | "persona" | "personaHistory" | "createAccount" | "updateAccount"
  | "savePersona" | "trialWrite" | "disconnect" | "board" | "revisions" | "createPost" | "editPost" | "approve" | "reject" | "schedule"
  | "cancel" | "resolveUnknown" | "stop" | "resume" | "sources" | "media" | "addSource" | "addSourceUrl" | "addMedia" | "generateDrafts" | "recentDrafts" | "generateImage"
  | "previewCsv" | "importCsv" | "syncRss" | "dashboard" | "insights" | "insightsCsv" | "experiments" | "createExperiment"
  | "evaluateExperiment" | "applyExperiment" | "applyRecommendation" | "revertRecommendation" | "pitches" | "decidePitch" | "ledger"
  | "addLedger" | "budgetStatus" | "todayOverview" | "auditLog" | "deleteAccount" | "beginConnect" | "completeConnect" | "confirmConnect" | "pendingConnection";

export type Api = Pick<OrbitService, ApiMethod>;

export interface DemoControls {
  now(): Date;
  advanceTo(iso: string): Promise<{ published: number; held: number; unknown: number }>;
  reset(): Promise<void>;
  inject(f: InjectedFailure): void;
  /** 実ネットワークへの送信回数（デモは常に0） */
  networkSends(): number;
  mockPublishRequests(): number;
}

export interface OrbitClient {
  mode: Mode;
  api: Api;
  demo: DemoControls | null;
  now(): Date;
}

export interface ApiErrorShape {
  code: string;
  message: string;
  retryable: boolean;
  traceId?: string;
  details?: unknown;
}
export class ClientError extends Error {
  constructor(public e: ApiErrorShape) {
    super(e.message);
  }
}

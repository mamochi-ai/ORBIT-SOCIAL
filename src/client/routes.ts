/**
 * /api の経路表（クライアントの組み立てとサーバーの検証を1か所で定義）。
 * 入力はサーバーで zod により検証する。owner_id は受け取らない。
 */
import { z } from "zod";
import type { ApiMethod } from "./api";

export type Verb = "GET" | "POST" | "PATCH" | "DELETE";
export interface Req {
  params: Record<string, string>;
  query: Record<string, string>;
  body: unknown;
}
export interface Route {
  verb: Verb;
  pattern: string; // "/posts/:id/approve"
  encode: (...args: never[]) => { path: string; query?: Record<string, string | number | undefined>; body?: unknown };
  decode: (r: Req) => unknown[];
}

const id = z.string().uuid();
const requestId = z.string().min(8).max(100);
const iso = z.string().datetime({ offset: true });
const num = (s: string | undefined, d: number) => (s === undefined || s === "" ? d : Number(s));
const themeRatio = z.object({ theme: z.string().max(40), pct: z.number().int().min(0).max(100) });
export const RulesSchema = z.object({
  schemaVersion: z.literal(1),
  audience: z.string().max(200), tone: z.string().max(200), endings: z.string().max(100), bannedWords: z.array(z.string().max(50)).max(100),
  avoid: z.string().max(300), imageStyle: z.string().max(200), assetIds: z.array(z.string().max(40)).max(50), cta: z.string().max(200),
  pillars: z.array(z.string().max(40)).max(20), themeRatios: z.array(themeRatio).min(1).max(20), allowedUrls: z.array(z.string().url().max(300)).max(50),
  imagePolicy: z.enum(["always", "sometimes", "never"]), needsSource: z.boolean(),
});
const grant = z.object({ themes: z.array(z.string()), dailyCap: z.number().int().min(1).max(20), budgetYen: z.number().int().min(0), hours: z.object({ from: z.string(), to: z.string() }), grantedAt: z.string(), allowAiFlags: z.boolean().optional() }).nullable();
const accountPatch = z.object({
  name: z.string().min(1).max(40).optional(), paused: z.boolean().optional(), level: z.union([z.literal(1), z.literal(2), z.literal(3), z.literal(4)]).optional(),
  autoSend: z.boolean().optional(), dailyCap: z.number().int().optional(), minIntervalMin: z.number().int().min(0).max(1440).optional(),
  slots: z.array(z.string()).max(12).optional(), weekdays: z.array(z.number().int().min(0).max(6)).optional(), monthlyCapYen: z.number().int().min(0).optional(),
  noteRssUrl: z.string().url().nullable().optional(), lv3Grant: grant.optional(),
}).strict();
const postBody = z.object({ text: z.string().max(2000), mediaId: id.nullable(), alt: z.string().max(1000).nullable(), sourceIds: z.array(id).max(10).optional() });

const P = (s: string) => s; // 可読性のため
export const ROUTES: Record<ApiMethod, Route> = {
  workspace: { verb: "GET", pattern: "/settings", encode: () => ({ path: "/settings" }), decode: () => [] },
  setupWorkspace: { verb: "POST", pattern: "/setup", encode: (i: { timezone: string }) => ({ path: "/setup", body: i }), decode: (r) => [z.object({ timezone: z.literal("Asia/Tokyo") }).parse(r.body)] },
  updateSettings: {
    verb: "PATCH", pattern: "/settings",
    encode: (patch: object, expectedVersion: number) => ({ path: "/settings", body: { patch, expectedVersion } }),
    decode: (r) => {
      const b = z.object({ patch: z.object({ monthlyCapYen: z.number().int().min(0).optional(), aiTextEnabled: z.boolean().optional(), aiImageEnabled: z.boolean().optional() }).strict(), expectedVersion: z.number().int() }).parse(r.body);
      return [b.patch, b.expectedVersion];
    },
  },
  accounts: { verb: "GET", pattern: "/accounts", encode: () => ({ path: "/accounts" }), decode: () => [] },
  createAccount: {
    verb: "POST", pattern: "/accounts", encode: (i: object) => ({ path: "/accounts", body: i }),
    decode: (r) => [z.object({ name: z.string().min(1).max(40), slug: z.string(), avatar: z.string().max(40), rules: RulesSchema.optional() }).strict().parse(r.body)],
  },
  updateAccount: {
    verb: "PATCH", pattern: "/accounts/:id", encode: (aid: string, patch: object, v: number) => ({ path: P(`/accounts/${aid}`), body: { patch, expectedVersion: v } }),
    decode: (r) => {
      const b = z.object({ patch: accountPatch, expectedVersion: z.number().int() }).parse(r.body);
      return [id.parse(r.params.id), b.patch, b.expectedVersion];
    },
  },
  deleteAccount: { verb: "DELETE", pattern: "/accounts/:id", encode: (aid: string) => ({ path: `/accounts/${aid}` }), decode: (r) => [id.parse(r.params.id)] },
  persona: { verb: "GET", pattern: "/accounts/:id/persona", encode: (aid: string) => ({ path: `/accounts/${aid}/persona` }), decode: (r) => [id.parse(r.params.id)] },
  personaHistory: { verb: "GET", pattern: "/accounts/:id/persona/history", encode: (aid: string) => ({ path: `/accounts/${aid}/persona/history` }), decode: (r) => [id.parse(r.params.id)] },
  savePersona: {
    verb: "POST", pattern: "/accounts/:id/persona",
    encode: (aid: string, rules: object, sampleText: string | null, v: number) => ({ path: `/accounts/${aid}/persona`, body: { rules, sampleText, expectedVersion: v } }),
    decode: (r) => {
      const b = z.object({ rules: RulesSchema, sampleText: z.string().max(1000).nullable(), expectedVersion: z.number().int() }).parse(r.body);
      return [id.parse(r.params.id), b.rules, b.sampleText, b.expectedVersion];
    },
  },
  trialWrite: { verb: "POST", pattern: "/accounts/:id/trial", encode: (aid: string, rules: object) => ({ path: `/accounts/${aid}/trial`, body: { rules } }), decode: (r) => [id.parse(r.params.id), z.object({ rules: RulesSchema }).parse(r.body).rules] },
  beginConnect: { verb: "POST", pattern: "/threads/connect", encode: (aid: string) => ({ path: "/threads/connect", body: { accountId: aid } }), decode: (r) => [z.object({ accountId: id }).parse(r.body).accountId, "__redirect__"] },
  completeConnect: { verb: "POST", pattern: "/threads/complete", encode: (code: string, state: string) => ({ path: "/threads/complete", body: { code, state } }), decode: (r) => { const b = z.object({ code: z.string().max(2000), state: z.string().max(200) }).parse(r.body); return [b.code, b.state, "__redirect__"]; } },
  pendingConnection: { verb: "GET", pattern: "/threads/pending/:id", encode: (aid: string) => ({ path: `/threads/pending/${aid}` }), decode: (r) => [id.parse(r.params.id)] },
  confirmConnect: { verb: "POST", pattern: "/threads/confirm", encode: (aid: string, remoteId: string) => ({ path: "/threads/confirm", body: { accountId: aid, remoteId } }), decode: (r) => { const b = z.object({ accountId: id, remoteId: z.string().max(64) }).parse(r.body); return [b.accountId, b.remoteId]; } },
  disconnect: { verb: "POST", pattern: "/threads/disconnect", encode: (aid: string) => ({ path: "/threads/disconnect", body: { accountId: aid } }), decode: (r) => [z.object({ accountId: id }).parse(r.body).accountId] },
  board: { verb: "GET", pattern: "/posts", encode: (aid?: string) => ({ path: "/posts", query: { accountId: aid } }), decode: (r) => [r.query.accountId ? id.parse(r.query.accountId) : undefined] },
  revisions: { verb: "GET", pattern: "/posts/:id/revisions", encode: (pid: string) => ({ path: `/posts/${pid}/revisions` }), decode: (r) => [id.parse(r.params.id)] },
  createPost: {
    verb: "POST", pattern: "/posts", encode: (i: object) => ({ path: "/posts", body: i }),
    decode: (r) => [postBody.extend({ accountId: id, sourceIds: z.array(id).max(10), theme: z.string().max(40).nullable().optional(), requestId }).strict().parse(r.body)],
  },
  editPost: {
    verb: "PATCH", pattern: "/posts/:id", encode: (pid: string, i: object, v: number) => ({ path: `/posts/${pid}`, body: { ...i, expectedVersion: v } }),
    decode: (r) => {
      const b = postBody.extend({ expectedVersion: z.number().int() }).parse(r.body);
      const { expectedVersion, ...rest } = b;
      return [id.parse(r.params.id), rest, expectedVersion];
    },
  },
  approve: { verb: "POST", pattern: "/posts/:id/approve", encode: (pid: string, v: number) => ({ path: `/posts/${pid}/approve`, body: { version: v } }), decode: (r) => [id.parse(r.params.id), z.object({ version: z.number().int() }).parse(r.body).version, "manual"] },
  reject: { verb: "POST", pattern: "/posts/:id/reject", encode: (pid: string, reason: string) => ({ path: `/posts/${pid}/reject`, body: { reason } }), decode: (r) => [id.parse(r.params.id), z.object({ reason: z.string().min(1).max(300) }).parse(r.body).reason] },
  schedule: {
    verb: "POST", pattern: "/posts/:id/schedule",
    encode: (pid: string, v: number, at: string, opts?: { force?: boolean }) => ({ path: `/posts/${pid}/schedule`, body: { version: v, scheduledAt: at, force: !!opts?.force } }),
    decode: (r) => { const b = z.object({ version: z.number().int(), scheduledAt: iso, force: z.boolean() }).parse(r.body); return [id.parse(r.params.id), b.version, b.scheduledAt, { force: b.force }]; },
  },
  cancel: { verb: "POST", pattern: "/posts/:id/cancel", encode: (pid: string) => ({ path: `/posts/${pid}/cancel`, body: {} }), decode: (r) => [id.parse(r.params.id)] },
  resolveUnknown: {
    verb: "POST", pattern: "/posts/:id/resolve", encode: (pid: string, res: string, remoteId?: string) => ({ path: `/posts/${pid}/resolve`, body: { resolution: res, remoteId } }),
    decode: (r) => { const b = z.object({ resolution: z.enum(["confirmed_unpublished", "confirmed_published"]), remoteId: z.string().max(64).optional() }).parse(r.body); return [id.parse(r.params.id), b.resolution, b.remoteId]; },
  },
  stop: { verb: "POST", pattern: "/automation/stop", encode: (scope: string, reason: string, aid?: string) => ({ path: "/automation/stop", body: { scope, reason, accountId: aid } }), decode: (r) => { const b = z.object({ scope: z.enum(["all", "account"]), reason: z.string().max(200), accountId: id.optional() }).parse(r.body); return [b.scope, b.reason, b.accountId]; } },
  resume: { verb: "POST", pattern: "/automation/resume", encode: (scope: string, aid?: string) => ({ path: "/automation/resume", body: { scope, accountId: aid } }), decode: (r) => { const b = z.object({ scope: z.enum(["all", "account"]), accountId: id.optional() }).parse(r.body); return [b.scope, b.accountId]; } },
  sources: { verb: "GET", pattern: "/sources", encode: (aid: string) => ({ path: "/sources", query: { accountId: aid } }), decode: (r) => [id.parse(r.query.accountId)] },
  addSource: { verb: "POST", pattern: "/sources", encode: (aid: string, i: object) => ({ path: "/sources", body: { accountId: aid, ...i } }), decode: (r) => { const b = z.object({ accountId: id, url: z.string().url().max(500), title: z.string().max(200), excerpt: z.string().max(1000) }).parse(r.body); return [b.accountId, { url: b.url, title: b.title, excerpt: b.excerpt }]; } },
  syncRss: { verb: "POST", pattern: "/sources/sync", encode: (aid: string) => ({ path: "/sources/sync", body: { accountId: aid } }), decode: (r) => [z.object({ accountId: id }).parse(r.body).accountId] },
  media: { verb: "GET", pattern: "/media", encode: (aid: string) => ({ path: "/media", query: { accountId: aid } }), decode: (r) => [id.parse(r.query.accountId)] },
  addMedia: {
    verb: "POST", pattern: "/media",
    encode: (aid: string, i: { bytes: Uint8Array; mime: string; alt: string; rights: string; label: string }) => ({ path: "/media", body: { accountId: aid, mime: i.mime, alt: i.alt, rights: i.rights, label: i.label, base64: toBase64(i.bytes) } }),
    decode: (r) => {
      const b = z.object({ accountId: id, mime: z.string(), alt: z.string().max(1000), rights: z.enum(["owned", "licensed", "unknown"]), label: z.string().max(100), base64: z.string().max(12_000_000) }).parse(r.body);
      return [b.accountId, { bytes: fromBase64(b.base64), mime: b.mime, alt: b.alt, rights: b.rights, label: b.label }];
    },
  },
  generateDrafts: {
    verb: "POST", pattern: "/drafts/generate", encode: (i: object) => ({ path: "/drafts/generate", body: i }),
    decode: (r) => [z.object({ accountId: id, theme: z.string().max(60), sourceIds: z.array(id).max(10), memo: z.string().max(2000), requestId }).strict().parse(r.body)],
  },
  addSourceUrl: {
    verb: "POST", pattern: "/sources/fetch", encode: (aid: string, url: string) => ({ path: "/sources/fetch", body: { accountId: aid, url } }),
    decode: (r) => { const b = z.object({ accountId: id, url: z.string().url().max(2000) }).strict().parse(r.body); return [b.accountId, b.url]; },
  },
  recentDrafts: {
    verb: "GET", pattern: "/drafts/recent", encode: (aid: string, limit?: number) => ({ path: "/drafts/recent", query: { accountId: aid, limit: limit ?? 3 } }),
    decode: (r) => [id.parse(r.query.accountId), z.number().int().min(1).max(5).parse(num(r.query.limit, 3))],
  },
  generateImage: { verb: "POST", pattern: "/media/generate", encode: (i: object) => ({ path: "/media/generate", body: i }), decode: (r) => [z.object({ accountId: id, brief: z.string().max(300), requestId }).strict().parse(r.body)] },
  previewCsv: { verb: "POST", pattern: "/csv/preview", encode: (csv: string) => ({ path: "/csv/preview", body: { csv } }), decode: (r) => [z.object({ csv: z.string().max(1_000_000) }).parse(r.body).csv] },
  importCsv: { verb: "POST", pattern: "/csv/import", encode: (csv: string, rid: string) => ({ path: "/csv/import", body: { csv, requestId: rid } }), decode: (r) => { const b = z.object({ csv: z.string().max(1_000_000), requestId }).parse(r.body); return [b.csv, b.requestId]; } },
  dashboard: {
    verb: "GET", pattern: "/dashboard", encode: (aid: string | null, days: number) => ({ path: "/dashboard", query: { accountId: aid ?? undefined, days } }),
    decode: (r) => [r.query.accountId ? id.parse(r.query.accountId) : null, z.union([z.literal(7), z.literal(30)]).parse(num(r.query.days, 7))],
  },
  insights: { verb: "GET", pattern: "/insights", encode: (f: Record<string, string | number | undefined>) => ({ path: "/insights", query: f }), decode: (r) => [insightFilter(r.query)] },
  insightsCsv: { verb: "GET", pattern: "/insights.csv", encode: (f: Record<string, string | number | undefined>) => ({ path: "/insights.csv", query: f }), decode: (r) => [insightFilter(r.query)] },
  experiments: { verb: "GET", pattern: "/experiments", encode: () => ({ path: "/experiments" }), decode: () => [] },
  createExperiment: {
    verb: "POST", pattern: "/experiments", encode: (i: object) => ({ path: "/experiments", body: i }),
    decode: (r) => [z.object({ accountId: id, hypothesis: z.string().min(1).max(300), variable: z.string().min(1).max(60), arms: z.tuple([z.string().max(30), z.string().max(30)]), days: z.number().int(), minN: z.number().int() }).strict().parse(r.body)],
  },
  evaluateExperiment: { verb: "GET", pattern: "/experiments/:id", encode: (eid: string) => ({ path: `/experiments/${eid}` }), decode: (r) => [id.parse(r.params.id)] },
  applyExperiment: { verb: "POST", pattern: "/experiments/:id/apply", encode: (eid: string, arm: string) => ({ path: `/experiments/${eid}/apply`, body: { arm } }), decode: (r) => [id.parse(r.params.id), z.object({ arm: z.string().max(30) }).parse(r.body).arm] },
  applyRecommendation: { verb: "POST", pattern: "/recommendations/:id/apply", encode: (rid: string) => ({ path: `/recommendations/${rid}/apply`, body: {} }), decode: (r) => [id.parse(r.params.id), { auto: false }] },
  revertRecommendation: { verb: "POST", pattern: "/recommendations/:id/revert", encode: (rid: string) => ({ path: `/recommendations/${rid}/revert`, body: {} }), decode: (r) => [id.parse(r.params.id)] },
  pitches: { verb: "GET", pattern: "/pitches", encode: () => ({ path: "/pitches" }), decode: () => [] },
  decidePitch: {
    verb: "POST", pattern: "/pitches/:id/decide", encode: (pid: string, decision: string, i?: object) => ({ path: `/pitches/${pid}/decide`, body: { decision, ...i } }),
    decode: (r) => { const b = z.object({ decision: z.enum(["adopted", "held", "rejected"]), slug: z.string().max(32).optional(), avatar: z.string().max(40).optional() }).parse(r.body); return [id.parse(r.params.id), b.decision, b.slug ? { slug: b.slug, avatar: b.avatar ?? "launch" } : undefined]; },
  },
  ledger: { verb: "GET", pattern: "/ledger", encode: () => ({ path: "/ledger" }), decode: () => [] },
  addLedger: {
    verb: "POST", pattern: "/ledger", encode: (i: object) => ({ path: "/ledger", body: i }),
    decode: (r) => [z.object({ date: z.string(), medium: z.string().min(1).max(60), kind: z.enum(["revenue", "cost"]), amount: z.string().max(20), currency: z.string().max(3), rate: z.string().max(20).nullable(), estimated: z.boolean(), memo: z.string().max(200), accountId: id.nullable() }).strict().parse(r.body)],
  },
  todayOverview: { verb: "GET", pattern: "/today", encode: () => ({ path: "/today" }), decode: () => [] },
  budgetStatus: { verb: "GET", pattern: "/budget", encode: () => ({ path: "/budget" }), decode: () => [] },
  auditLog: { verb: "GET", pattern: "/audit", encode: (limit?: number) => ({ path: "/audit", query: { limit } }), decode: (r) => [Math.min(500, num(r.query.limit, 100))] },
};

function insightFilter(q: Record<string, string>) {
  return z.object({
    accountId: id.optional(), days: z.number().int().min(1).max(365), format: z.enum(["all", "image", "text"]).optional(),
    weekday: z.number().int().min(0).max(6).optional(), hourBand: z.number().int().min(0).max(2).optional(),
  }).parse({
    accountId: q.accountId || undefined, days: num(q.days, 7), format: q.format || undefined,
    weekday: q.weekday ? Number(q.weekday) : undefined, hourBand: q.hourBand ? Number(q.hourBand) : undefined,
  });
}

export function toBase64(b: Uint8Array): string {
  let s = "";
  for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode(...b.subarray(i, i + 0x8000));
  return btoa(s);
}
export function fromBase64(s: string): Uint8Array {
  const bin = atob(s);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

export function matchRoute(verb: string, path: string): { method: ApiMethod; params: Record<string, string> } | null {
  const parts = path.split("/").filter(Boolean);
  for (const [method, r] of Object.entries(ROUTES) as [ApiMethod, Route][]) {
    if (r.verb !== verb) continue;
    const pp = r.pattern.split("/").filter(Boolean);
    if (pp.length !== parts.length) continue;
    const params: Record<string, string> = {};
    if (pp.every((seg, i) => (seg.startsWith(":") ? ((params[seg.slice(1)] = decodeURIComponent(parts[i]!)), true) : seg === parts[i]))) return { method, params };
  }
  return null;
}

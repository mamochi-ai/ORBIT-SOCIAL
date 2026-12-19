/** /api の共通処理：所有者の確定、サービス組み立て、応答封筒 {data}|{error}。 */
import "server-only";
import { NextResponse } from "next/server";
import { OrbitService } from "@/core/service";
import type { Adapters } from "@/core/providers";
import { OrbitError } from "@/domain/errors";
import { systemClock } from "@/domain/time";
import { traceId } from "@/domain/ids";
import { env } from "./env";
import { adminClient, sessionOwner } from "./supabase";
import { SupabaseRepo } from "./supabaseRepo";
import { ThreadsApi } from "./adapters/threads";
import { DbSecretStore, parseKey } from "./adapters/secrets";
import { SupabaseMediaStore } from "./adapters/storage";
import { OpenAiImage, OpenAiText } from "./adapters/openai";
import { SafeFeedFetcher } from "./adapters/feed";
import { SafePageFetcher } from "./adapters/page";

export function buildAdapters(): Adapters {
  const sb = adminClient();
  const appId = env.threadsAppId(), secret = env.threadsAppSecret();
  const threads = new ThreadsApi({ appId: appId ?? "", appSecret: secret ?? "", graphBase: env.threadsGraphBase() });
  const key = env.openaiKey();
  const tm = env.openaiTextModel(), im = env.openaiImageModel();
  return {
    provider: threads,
    oauth: appId && secret ? threads : null,
    secrets: new DbSecretStore(sb, parseKey(env.encryptionKey())),
    text: key && tm ? new OpenAiText({ key, model: tm, priceYen: env.priceTextYen(), usdIn: env.textUsdIn(), usdOut: env.textUsdOut(), usdJpy: env.usdJpy() }) : null,
    image: key && im ? new OpenAiImage({ key, model: im, priceYen: env.priceImageYen() }) : null,
    media: new SupabaseMediaStore(sb),
    feed: new SafeFeedFetcher(env.rssHosts()),
    page: new SafePageFetcher(),
  };
}

export function serviceFor(ownerId: string, actor = "owner") {
  return new OrbitService({
    repo: new SupabaseRepo(adminClient()), adapters: buildAdapters(), clock: systemClock, ownerId, actor, mode: "production", rssAllowedHosts: env.rssHosts(),
  });
}

export function redirectUri(): string {
  const base = env.appUrl();
  if (!base) throw new OrbitError("not_configured", "NEXT_PUBLIC_APP_URL が未設定です");
  return new URL("/api/threads/callback", base).toString();
}

export function errorResponse(e: unknown): NextResponse {
  const t = traceId();
  if (e instanceof OrbitError) return NextResponse.json({ error: { code: e.code, message: e.message, retryable: e.retryable, traceId: t, details: e.details } }, { status: e.status });
  if (e && typeof e === "object" && "issues" in e) return NextResponse.json({ error: { code: "validation", message: "入力内容を確認してください", retryable: false, traceId: t } }, { status: 422 });
  // 想定外：内容は記録するが秘密が含まれうるためメッセージは返さない
  console.error(`[orbit] ${t}`, e instanceof Error ? e.name : "error");
  return NextResponse.json({ error: { code: "internal", message: "処理できませんでした", retryable: true, traceId: t } }, { status: 500 });
}

export async function requireOwner(): Promise<string> {
  const owner = await sessionOwner();
  if (!owner) throw new OrbitError("unauthenticated", "ログインが必要です");
  return owner;
}

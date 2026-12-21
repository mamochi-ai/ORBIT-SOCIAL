import { NextResponse, type NextRequest } from "next/server";
import { env } from "@/server/env";
import { verifySignature } from "@/server/signing";
import { adminClient } from "@/server/supabase";
import { SupabaseRepo } from "@/server/supabaseRepo";
import { errorResponse, serviceFor } from "@/server/http";

export const dynamic = "force-dynamic";
// Lv.3 の自動運用で AI 生成（最大60秒）を含むことがあるため余裕を持たせる
export const maxDuration = 120;
/** 毎分の定期処理：配信 → 照合 → 指標同期 → 期限が近い認可の更新。署名必須。 */
export async function POST(req: NextRequest) {
  const body = await req.text();
  if (!verifySignature(env.internalKey(), req.headers.get("x-orbit-timestamp"), req.headers.get("x-orbit-signature"), body))
    return NextResponse.json({ error: { code: "forbidden", message: "署名が正しくありません", retryable: false } }, { status: 403 });
  try {
    const owners = await new SupabaseRepo(adminClient()).allOwners();
    const results = [];
    for (const owner of owners) {
      const svc = serviceFor(owner, "scheduler");
      const r = await svc.tick("cron-" + Date.now().toString(36));
      const refreshed = await svc.refreshTokens();
      results.push({ published: r.published, held: r.held, unknown: r.unknown, synced: r.synced, refreshed, auto: r.auto, adjust: r.adjust });
    }
    return NextResponse.json({ data: { owners: owners.length, results } });
  } catch (e) {
    return errorResponse(e);
  }
}

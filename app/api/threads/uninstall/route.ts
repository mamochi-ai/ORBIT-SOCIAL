import { NextResponse, type NextRequest } from "next/server";
import { env } from "@/server/env";
import { parseSignedRequest } from "@/server/metaSigned";
import { revokeRemoteUser } from "@/server/threadsDeauth";

export const dynamic = "force-dynamic";
/** Meta の「アンインストール用コールバック」：利用者が Threads 側で連携を解除したら、該当媒体の連携を外し予約を保留にする */
export async function POST(req: NextRequest) {
  const form = await req.formData().catch(() => null);
  const s = parseSignedRequest(form?.get("signed_request")?.toString(), env.threadsAppSecret() ?? "");
  if (!s) return NextResponse.json({ error: "invalid signed_request" }, { status: 400 });
  await revokeRemoteUser(s.userId, false);
  return NextResponse.json({ ok: true });
}

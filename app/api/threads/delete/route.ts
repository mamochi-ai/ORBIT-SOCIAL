import { randomBytes } from "node:crypto";
import { NextResponse, type NextRequest } from "next/server";
import { env } from "@/server/env";
import { parseSignedRequest } from "@/server/metaSigned";
import { revokeRemoteUser } from "@/server/threadsDeauth";

export const dynamic = "force-dynamic";
/** Meta の「削除用コールバック」：連携を外し、保存していた Threads 側の識別情報と認証情報を消す */
export async function POST(req: NextRequest) {
  const form = await req.formData().catch(() => null);
  const s = parseSignedRequest(form?.get("signed_request")?.toString(), env.threadsAppSecret() ?? "");
  if (!s) return NextResponse.json({ error: "invalid signed_request" }, { status: 400 });
  await revokeRemoteUser(s.userId, true);
  const code = randomBytes(8).toString("hex");
  const base = env.appUrl() ?? req.nextUrl.origin;
  return NextResponse.json({ url: `${base}/api/threads/delete?code=${code}`, confirmation_code: code });
}
/** 削除状況の確認ページ（Meta が利用者に案内する URL） */
export async function GET(req: NextRequest) {
  const code = (req.nextUrl.searchParams.get("code") ?? "").replace(/[^0-9a-f]/g, "").slice(0, 32);
  return new NextResponse(`ORBIT SOCIAL: Threads 連携データの削除依頼${code ? `（確認コード ${code}）` : ""}は受け付け済みで、認証情報と Threads の識別情報は削除されています。`, {
    headers: { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store" },
  });
}

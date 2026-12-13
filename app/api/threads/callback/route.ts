import { NextResponse, type NextRequest } from "next/server";
import { redirectUri, requireOwner, serviceFor } from "@/server/http";
import { OrbitError } from "@/domain/errors";

export const dynamic = "force-dynamic";
/** Threads 認可後の戻り先。state を照合・消費し、確認画面（アカウント）へ戻す。code や token は URL に残さない。 */
export async function GET(req: NextRequest) {
  const back = new URL("/", req.nextUrl.origin);
  try {
    const code = req.nextUrl.searchParams.get("code");
    const state = req.nextUrl.searchParams.get("state");
    if (req.nextUrl.searchParams.get("error")) throw new OrbitError("forbidden", "連携が取り消されました");
    if (!code || !state) throw new OrbitError("validation", "認可結果が不足しています");
    const owner = await requireOwner();
    const r = await serviceFor(owner).completeConnect(code, state, redirectUri());
    back.hash = `#/accounts/${r.accountId}`;
  } catch (e) {
    back.hash = `#/accounts`; back.searchParams.set("connectError", e instanceof OrbitError ? e.code : "internal");
  }
  return NextResponse.redirect(back, { status: 303 });
}

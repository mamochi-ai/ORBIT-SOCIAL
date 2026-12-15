import { NextResponse, type NextRequest } from "next/server";
import { redirectUri, requireOwner, serviceFor } from "@/server/http";
import { OrbitError } from "@/domain/errors";
import { ProviderError } from "@/core/providers";

export const dynamic = "force-dynamic";
/** Threads 認可後の戻り先。state を照合・消費し、確認画面（アカウント）へ戻す。code や token は URL に残さない。
 *  失敗時は理由のコードと短い説明（トークンを含まない）をアカウント画面へ渡し、サーバーログにも残す。 */
export async function GET(req: NextRequest) {
  const back = new URL("/", req.nextUrl.origin);
  try {
    const q = req.nextUrl.searchParams;
    if (q.get("error")) throw new OrbitError("forbidden", `Threads 側で認可されませんでした（${(q.get("error_reason") ?? q.get("error")) ?? ""}）`);
    const code = q.get("code")?.replace(/#_$/, "");
    const state = q.get("state");
    if (!code || !state) throw new OrbitError("validation", "認可結果（code・state）が戻り先に届いていません");
    const owner = await requireOwner();
    const r = await serviceFor(owner).completeConnect(code, state, redirectUri());
    back.hash = `#/accounts/${r.accountId}`;
  } catch (e) {
    const code = e instanceof OrbitError ? e.code : e instanceof ProviderError ? `provider_${e.kind}` : "internal";
    const detail = e instanceof OrbitError || e instanceof ProviderError ? e.message : "予期しないエラー";
    console.error("[threads/callback]", code, detail);
    back.hash = `#/accounts`;
    back.searchParams.set("connectError", code);
    back.searchParams.set("connectDetail", detail.slice(0, 160));
  }
  return NextResponse.redirect(back, { status: 303 });
}

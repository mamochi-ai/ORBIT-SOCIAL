import { NextResponse } from "next/server";
import { configStatus } from "@/server/env";
import { sessionOwner } from "@/server/supabase";

export const dynamic = "force-dynamic";
/** 設定の有無とログイン状態のみ返す（値は返さない） */
export async function GET() {
  const s = configStatus();
  const signedIn = s.ready ? await sessionOwner().then((o) => !!o, () => false) : false;
  return NextResponse.json({ data: { ...s, signedIn } }, { headers: { "cache-control": "no-store" } });
}

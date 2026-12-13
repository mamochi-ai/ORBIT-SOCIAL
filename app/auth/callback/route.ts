import { NextResponse, type NextRequest } from "next/server";
import { createServerClient } from "@supabase/ssr";
import { cookies } from "next/headers";
import { env } from "@/server/env";

export const dynamic = "force-dynamic";
/** Supabase のメールリンク（PKCE）からの戻り先 */
export async function GET(req: NextRequest) {
  const code = req.nextUrl.searchParams.get("code");
  const url = env.supabaseUrl(), anon = env.supabaseAnonKey();
  const home = new URL("/", req.nextUrl.origin);
  if (!code || !url || !anon) return NextResponse.redirect(home, { status: 303 });
  const store = await cookies();
  const sb = createServerClient(url, anon, { cookies: { getAll: () => store.getAll(), setAll: (l) => l.forEach((c) => store.set(c.name, c.value, c.options)) } });
  await sb.auth.exchangeCodeForSession(code);
  return NextResponse.redirect(home, { status: 303 });
}

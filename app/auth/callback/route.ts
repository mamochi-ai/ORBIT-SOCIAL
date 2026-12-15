import { NextResponse, type NextRequest } from "next/server";
import { createServerClient } from "@supabase/ssr";
import { cookies } from "next/headers";
import { env } from "@/server/env";

export const dynamic = "force-dynamic";

function back(req: NextRequest, error?: string) {
  const home = new URL("/", req.nextUrl.origin);
  if (error) home.searchParams.set("authError", error.slice(0, 200));
  return NextResponse.redirect(home, { status: 303 });
}

/** Supabase のメールリンク（PKCE）からの戻り先。失敗理由は authError としてログイン画面へ渡す */
export async function GET(req: NextRequest) {
  const q = req.nextUrl.searchParams;
  const supaError = q.get("error_code") ?? q.get("error");
  if (supaError) return back(req, supaError);
  const code = q.get("code");
  const url = env.supabaseUrl(), anon = env.supabaseAnonKey();
  if (!url || !anon) return back(req, "not_configured");
  if (!code) return back(req, "no_code");
  const store = await cookies();
  const sb = createServerClient(url, anon, { cookies: { getAll: () => store.getAll(), setAll: (l) => l.forEach((c) => store.set(c.name, c.value, c.options)) } });
  const { error } = await sb.auth.exchangeCodeForSession(code);
  if (error) return back(req, (error as { code?: string }).code ?? error.message);
  return back(req);
}

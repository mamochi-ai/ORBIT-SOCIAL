import "server-only";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { createServerClient } from "@supabase/ssr";
import { cookies } from "next/headers";
import { env } from "./env";
import { OrbitError } from "@/domain/errors";

let admin: SupabaseClient | null = null;
/** service_role クライアント（サーバー専用）。全クエリで owner_id を明示して絞る */
export function adminClient(): SupabaseClient {
  const url = env.supabaseUrl(), key = env.serviceRoleKey();
  if (!url || !key) throw new OrbitError("not_configured", "Supabase が未設定です");
  admin ??= createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
  return admin;
}

/** セッションから所有者を確定（入力の owner_id は使わない） */
export async function sessionOwner(): Promise<string | null> {
  const url = env.supabaseUrl(), anon = env.supabaseAnonKey();
  if (!url || !anon) return null;
  const store = await cookies();
  const sb = createServerClient(url, anon, {
    cookies: {
      getAll: () => store.getAll(),
      setAll: (list) => {
        try {
          for (const c of list) store.set(c.name, c.value, c.options);
        } catch {
          /* Route Handler 以外からの呼び出し */
        }
      },
    },
  });
  const { data, error } = await sb.auth.getUser();
  if (error || !data.user) return null;
  return data.user.id;
}

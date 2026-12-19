/** サーバー専用の設定。秘密値はこのモジュール経由でのみ読む（クライアントへ渡さない）。 */
import "server-only";

const get = (k: string) => {
  const v = process.env[k];
  return v && v.trim() ? v.trim() : null;
};

export const env = {
  supabaseUrl: () => get("NEXT_PUBLIC_SUPABASE_URL"),
  supabaseAnonKey: () => get("NEXT_PUBLIC_SUPABASE_ANON_KEY"),
  serviceRoleKey: () => get("SUPABASE_SERVICE_ROLE_KEY"),
  appUrl: () => get("NEXT_PUBLIC_APP_URL"),
  internalKey: () => get("ORBIT_INTERNAL_SIGNING_KEY"),
  threadsAppId: () => get("THREADS_APP_ID"),
  threadsAppSecret: () => get("THREADS_APP_SECRET"),
  threadsGraphBase: () => get("THREADS_GRAPH_BASE") ?? "https://graph.threads.com",
  encryptionKey: () => get("ORBIT_SECRET_ENCRYPTION_KEY"),
  openaiKey: () => get("OPENAI_API_KEY"),
  openaiTextModel: () => get("OPENAI_TEXT_MODEL"),
  openaiImageModel: () => get("OPENAI_IMAGE_MODEL"),
  priceTextYen: () => num(get("ORBIT_PRICE_TEXT_YEN")),
  priceImageYen: () => num(get("ORBIT_PRICE_IMAGE_YEN")),
  textUsdIn: () => num(get("ORBIT_TEXT_USD_PER_MTOK_IN")),
  textUsdOut: () => num(get("ORBIT_TEXT_USD_PER_MTOK_OUT")),
  usdJpy: () => num(get("ORBIT_USD_JPY")),
  rssHosts: () => (get("ORBIT_RSS_ALLOWED_HOSTS") ?? "note.com").split(",").map((s) => s.trim()).filter(Boolean),
};
function num(v: string | null): number | null {
  if (v === null) return null;
  const n = Number(v);
  return Number.isFinite(n) && n >= 0 ? n : null;
}

/** 本番に必要な設定の有無（値は返さない） */
export function configStatus() {
  const missing: string[] = [];
  if (!env.supabaseUrl()) missing.push("NEXT_PUBLIC_SUPABASE_URL（Supabase のURL）");
  if (!env.supabaseAnonKey()) missing.push("NEXT_PUBLIC_SUPABASE_ANON_KEY（Supabase の公開キー）");
  if (!env.serviceRoleKey()) missing.push("SUPABASE_SERVICE_ROLE_KEY（サーバー専用）");
  if (!env.encryptionKey()) missing.push("ORBIT_SECRET_ENCRYPTION_KEY（認証情報の暗号化鍵）");
  if (!env.appUrl()) missing.push("NEXT_PUBLIC_APP_URL（OAuth のリダイレクト先固定）");
  const threads = !!(env.threadsAppId() && env.threadsAppSecret());
  const ai = !!(env.openaiKey() && env.openaiTextModel());
  const cron = !!env.internalKey();
  return { ready: missing.length === 0, missing, threads, ai, cron };
}

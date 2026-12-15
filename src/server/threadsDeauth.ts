import { adminClient } from "./supabase";
import { serviceFor } from "./http";

/** Meta からの連携解除／データ削除通知を受け、該当 Threads ユーザーにつながる全媒体の連携を外す */
export async function revokeRemoteUser(remoteId: string, purge: boolean): Promise<number> {
  const { data, error } = await adminClient().from("connections").select("owner_id, account_id").eq("remote_id", remoteId);
  if (error) throw new Error("connections lookup failed");
  const seen = new Set<string>();
  for (const r of (data ?? []) as { owner_id: string; account_id: string }[]) {
    const key = r.owner_id + ":" + r.account_id;
    if (seen.has(key)) continue;
    seen.add(key);
    await serviceFor(r.owner_id, "meta").disconnect(r.account_id).catch(() => undefined);
  }
  if (purge) {
    const { error: e2 } = await adminClient().from("connections").update({ remote_id: null, username: null, scopes: [] }).eq("remote_id", remoteId);
    if (e2) throw new Error("connections purge failed");
  }
  return seen.size;
}

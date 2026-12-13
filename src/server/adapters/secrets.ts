/** 認証情報の保存：AES-256-GCM で暗号化して secrets 表へ（service_role のみ）。DB には参照IDだけを渡す。 */
import "server-only";
import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { ProviderCredential, SecretStore } from "@/core/providers";
import { OrbitError } from "@/domain/errors";

type Secret = ProviderCredential & { expiresAt: string | null };

export function encrypt(key: Buffer, plain: string): string {
  const iv = randomBytes(12);
  const c = createCipheriv("aes-256-gcm", key, iv);
  const ct = Buffer.concat([c.update(plain, "utf8"), c.final()]);
  return ["v1", iv.toString("base64"), c.getAuthTag().toString("base64"), ct.toString("base64")].join(".");
}
export function decrypt(key: Buffer, blob: string): string {
  const [v, iv, tag, ct] = blob.split(".");
  if (v !== "v1" || !iv || !tag || !ct) throw new Error("bad secret format");
  const d = createDecipheriv("aes-256-gcm", key, Buffer.from(iv, "base64"));
  d.setAuthTag(Buffer.from(tag, "base64"));
  return Buffer.concat([d.update(Buffer.from(ct, "base64")), d.final()]).toString("utf8");
}
export function parseKey(b64: string | null): Buffer {
  const k = b64 ? Buffer.from(b64, "base64") : Buffer.alloc(0);
  if (k.length !== 32) throw new OrbitError("not_configured", "ORBIT_SECRET_ENCRYPTION_KEY は32バイトのbase64が必要です");
  return k;
}

export class DbSecretStore implements SecretStore {
  constructor(private sb: SupabaseClient, private key: Buffer) {}
  async put(ownerId: string, v: Secret) {
    const { data, error } = await this.sb.from("secrets").insert({ owner_id: ownerId, ciphertext: encrypt(this.key, JSON.stringify(v)) }).select("id").single();
    if (error || !data) throw new OrbitError("internal", "認証情報を保存できませんでした");
    return `secret:${data.id as string}`;
  }
  async get(ownerId: string, ref: string): Promise<Secret | null> {
    if (!ref.startsWith("secret:")) return null;
    const { data } = await this.sb.from("secrets").select("ciphertext").eq("owner_id", ownerId).eq("id", ref.slice(7)).maybeSingle();
    if (!data) return null;
    try {
      return JSON.parse(decrypt(this.key, data.ciphertext as string)) as Secret;
    } catch {
      return null;
    }
  }
  async remove(ownerId: string, ref: string) {
    if (ref.startsWith("secret:")) await this.sb.from("secrets").delete().eq("owner_id", ownerId).eq("id", ref.slice(7));
  }
}

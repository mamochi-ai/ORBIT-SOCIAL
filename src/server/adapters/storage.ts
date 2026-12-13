/** 画像保存：Supabase Storage の非公開バケット。外部取得用は期限付き署名URLのみ。 */
import "server-only";
import { createHash, randomUUID } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { MediaStore } from "@/core/providers";
import { OrbitError } from "@/domain/errors";

const BUCKET = "orbit-media";
const EXT: Record<string, string> = { "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp" };

export class SupabaseMediaStore implements MediaStore {
  constructor(private sb: SupabaseClient) {}
  async put(ownerId: string, bytes: Uint8Array, mime: string) {
    const sha256 = createHash("sha256").update(bytes).digest("hex");
    const objectKey = `${ownerId}/${randomUUID()}.${EXT[mime] ?? "bin"}`;
    const { error } = await this.sb.storage.from(BUCKET).upload(objectKey, bytes, { contentType: mime, upsert: false });
    if (error) throw new OrbitError("internal", "画像を保存できませんでした", true);
    return { objectKey, sha256 };
  }
  async signedUrl(ownerId: string, objectKey: string, ttlSec: number) {
    if (!objectKey.startsWith(ownerId + "/")) throw new OrbitError("forbidden", "別所有者の画像です");
    const { data, error } = await this.sb.storage.from(BUCKET).createSignedUrl(objectKey, ttlSec);
    if (error || !data) throw new OrbitError("internal", "署名URLを作れませんでした", true);
    return data.signedUrl;
  }
  async publicPreviewUrl(ownerId: string, objectKey: string) {
    return this.signedUrl(ownerId, objectKey, 300);
  }
}

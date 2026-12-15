import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { adminClient } from "@/server/supabase";
import { SupabaseRepo } from "@/server/supabaseRepo";
import { SupabaseMediaStore } from "@/server/adapters/storage";
import { errorResponse, requireOwner } from "@/server/http";
import { OrbitError } from "@/domain/errors";

export const dynamic = "force-dynamic";
/** 登録画像のプレビュー：所有者本人のみ。非公開バケットの短期署名URL（5分）へ転送する */
export async function GET(_req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  try {
    const owner = await requireOwner();
    const id = z.string().uuid().parse((await ctx.params).id);
    const m = await new SupabaseRepo(adminClient()).get("media", owner, id);
    if (!m) throw new OrbitError("not_found", "画像が見つかりません");
    const url = await new SupabaseMediaStore(adminClient()).publicPreviewUrl(owner, m.objectKey);
    return NextResponse.redirect(url, { status: 302, headers: { "cache-control": "private, max-age=240" } });
  } catch (e) {
    return errorResponse(e);
  }
}

import { NextResponse, type NextRequest } from "next/server";
import { matchRoute, ROUTES } from "@/client/routes";
import type { OrbitService } from "@/core/service";
import { OrbitError } from "@/domain/errors";
import { errorResponse, redirectUri, requireOwner, serviceFor } from "@/server/http";

export const dynamic = "force-dynamic";
const MAX_BODY = 12_000_000; // 画像の base64 を含む

async function handle(req: NextRequest, ctx: { params: Promise<{ path: string[] }> }) {
  try {
    // 同一オリジン以外からの変更要求は拒否
    if (req.method !== "GET") {
      const origin = req.headers.get("origin");
      if (origin && origin !== req.nextUrl.origin) throw new OrbitError("forbidden", "許可されていない送信元です");
    }
    const { path } = await ctx.params;
    const m = matchRoute(req.method, "/" + path.join("/"));
    if (!m) throw new OrbitError("not_found", "経路がありません");
    const owner = await requireOwner();
    let body: unknown = undefined;
    if (req.method !== "GET" && req.method !== "DELETE") {
      const text = await req.text();
      if (text.length > MAX_BODY) throw new OrbitError("validation", "送信データが大きすぎます");
      body = text ? JSON.parse(text) : undefined;
    }
    const args = ROUTES[m.method].decode({ params: m.params, query: Object.fromEntries(req.nextUrl.searchParams), body }).map((a) => (a === "__redirect__" ? redirectUri() : a));
    const svc = serviceFor(owner);
    const fn = (svc as unknown as Record<string, (...a: unknown[]) => Promise<unknown>>)[m.method as keyof OrbitService];
    const data = await fn!.apply(svc, args);
    if (m.method === "insightsCsv") return new NextResponse(String(data), { headers: { "content-type": "text/csv; charset=utf-8", "cache-control": "no-store" } });
    return NextResponse.json({ data: data ?? null }, { headers: { "cache-control": "no-store" } });
  } catch (e) {
    if (e instanceof SyntaxError) return errorResponse(new OrbitError("validation", "JSONの形式が正しくありません"));
    return errorResponse(e);
  }
}
export { handle as GET, handle as POST, handle as PATCH, handle as DELETE };

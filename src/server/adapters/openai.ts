/**
 * 有料AI（APIモード）。モデル名と単価は環境変数で指定し、未設定なら呼ばない（単価不明は保留）。
 * 文章：POST /v1/responses（JSON出力）／画像：POST /v1/images/generations（b64_json）
 */
import type { ImageGenerator, TextGenerator } from "@/core/providers";
import { ProviderError } from "@/core/providers";
import { DEFAULT_USD_JPY, priceFor, readUsage, usageCost, type UsdPrice } from "@/domain/pricing";

type Fetch = typeof fetch;
const BASE = "https://api.openai.com/v1";

async function post(f: Fetch, key: string, path: string, body: unknown, timeoutMs: number) {
  let res: Response;
  try {
    res = await f(`${BASE}${path}`, {
      method: "POST",
      headers: { authorization: `Bearer ${key}`, "content-type": "application/json" },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch {
    throw new ProviderError("transient_unsent", "AI API に接続できませんでした");
  }
  const json = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  if (!res.ok) {
    const kind = res.status === 429 ? "transient_unsent" : res.status === 401 ? "auth" : "permanent";
    throw new ProviderError(kind, `AI API エラー（HTTP ${res.status}）${errorDetail(json)}`);
  }
  return json;
}

/** 応答のエラー理由を短く取り出す。キーらしき文字列は伏せる（記録・画面表示用） */
export function errorDetail(json: Record<string, unknown>): string {
  const e = json.error as { code?: unknown; message?: unknown } | undefined;
  if (!e || typeof e !== "object") return "";
  const parts = [typeof e.code === "string" ? e.code : "", typeof e.message === "string" ? e.message : ""].filter(Boolean);
  if (!parts.length) return "";
  return " " + parts.join(": ").replace(/sk-[A-Za-z0-9_\-*]+/g, "sk-***").slice(0, 200);
}

export class OpenAiText implements TextGenerator {
  readonly label: string;
  private price: UsdPrice | null;
  constructor(
    private cfg: { key: string; model: string; priceYen: number | null; usdIn?: number | null; usdOut?: number | null; usdJpy?: number | null },
    private f: Fetch = (...a) => fetch(...a),
  ) {
    this.label = `OpenAI ${cfg.model}`;
    this.price = priceFor(cfg.model, { inPerMTok: cfg.usdIn ?? null, outPerMTok: cfg.usdOut ?? null });
  }
  maxEstimateYen() {
    return this.cfg.priceYen;
  }
  async generate(prompt: { system: string; user: string }) {
    const j = await post(this.f, this.cfg.key, "/responses", {
      model: this.cfg.model,
      instructions: prompt.system,
      // json_object 形式は「入力」側に JSON の語が必要（instructions だけでは 400 になる）
      input: `${prompt.user}\n\n出力形式：JSON オブジェクトのみ`,
      text: { format: { type: "json_object" } },
    }, 60_000);
    const out = (j.output as { type: string; content?: { type: string; text?: string }[] }[] | undefined) ?? [];
    const raw = out.flatMap((o) => o.content ?? []).filter((c) => c.type === "output_text").map((c) => c.text ?? "").join("");
    // 応答のトークン数 × 単価で実費を出す。読めない・単価不明なら設定単価（推計）で記録する
    const u = readUsage(j);
    if (u && this.price) {
      const c = usageCost(u.inputTokens, u.outputTokens, this.price, this.cfg.usdJpy || DEFAULT_USD_JPY);
      return { raw, costYen: c.yen, usage: { inputTokens: c.inputTokens, outputTokens: c.outputTokens, usd: c.usd, rate: c.rate } };
    }
    return { raw, costYen: this.cfg.priceYen ?? 0 };
  }
}

export class OpenAiImage implements ImageGenerator {
  readonly label: string;
  constructor(private cfg: { key: string; model: string; priceYen: number | null }, private f: Fetch = (...a) => fetch(...a)) {
    this.label = `OpenAI ${cfg.model}`;
  }
  maxEstimateYen() {
    return this.cfg.priceYen;
  }
  async generate(brief: string, style: string) {
    const j = await post(this.f, this.cfg.key, "/images/generations", { model: this.cfg.model, prompt: `${brief}\nスタイル: ${style}`, size: "1024x1024", n: 1 }, 120_000);
    const b64 = (j.data as { b64_json?: string }[] | undefined)?.[0]?.b64_json;
    if (!b64) throw new ProviderError("permanent", "画像が返りませんでした");
    return { bytes: Uint8Array.from(Buffer.from(b64, "base64")), mime: "image/png", costYen: this.cfg.priceYen ?? 0 };
  }
}

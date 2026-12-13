/**
 * 有料AI（APIモード）。モデル名と単価は環境変数で指定し、未設定なら呼ばない（単価不明は保留）。
 * 文章：POST /v1/responses（JSON出力）／画像：POST /v1/images/generations（b64_json）
 */
import type { ImageGenerator, TextGenerator } from "@/core/providers";
import { ProviderError } from "@/core/providers";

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
  if (!res.ok) throw new ProviderError(res.status === 429 ? "transient_unsent" : res.status === 401 ? "auth" : "permanent", `AI API エラー（HTTP ${res.status}）`);
  return json;
}

export class OpenAiText implements TextGenerator {
  readonly label: string;
  constructor(private cfg: { key: string; model: string; priceYen: number | null }, private f: Fetch = (...a) => fetch(...a)) {
    this.label = `OpenAI ${cfg.model}`;
  }
  maxEstimateYen() {
    return this.cfg.priceYen;
  }
  async generate(prompt: { system: string; user: string }) {
    const j = await post(this.f, this.cfg.key, "/responses", {
      model: this.cfg.model,
      instructions: prompt.system,
      input: prompt.user,
      text: { format: { type: "json_object" } },
    }, 60_000);
    const out = (j.output as { type: string; content?: { type: string; text?: string }[] }[] | undefined) ?? [];
    const raw = out.flatMap((o) => o.content ?? []).filter((c) => c.type === "output_text").map((c) => c.text ?? "").join("");
    // 実費は請求側で確定するため、ここでは上限見積（設定単価）で記録し、推計として扱う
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

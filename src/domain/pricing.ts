/**
 * 有料AIの実費計算。応答に含まれるトークン数 × モデル単価（米ドル/100万トークン）で求める。
 * 円換算は設定レート（ORBIT_USD_JPY、未設定なら既定値）で行うため、円は目安として扱う。
 */
export interface UsdPrice {
  inPerMTok: number;
  outPerMTok: number;
}
export const DEFAULT_USD_JPY = 150;

/** 既知モデルの単価（米ドル/100万トークン）。新しいモデルは環境変数で上書きする */
const TABLE: Record<string, UsdPrice> = {
  "gpt-6-luna": { inPerMTok: 0.1, outPerMTok: 0.5 },
  "gpt-6.1-terra": { inPerMTok: 1, outPerMTok: 5 },
  "gpt-6.1-sol": { inPerMTok: 2, outPerMTok: 10 },
  "gpt-6.2-sol": { inPerMTok: 2, outPerMTok: 10 },
};

export function priceFor(model: string, override?: { inPerMTok: number | null; outPerMTok: number | null }): UsdPrice | null {
  if (override && override.inPerMTok !== null && override.outPerMTok !== null) return { inPerMTok: override.inPerMTok, outPerMTok: override.outPerMTok };
  return TABLE[model] ?? null;
}

export interface Usage {
  inputTokens: number;
  outputTokens: number;
  usd: number;
  rate: number;
}

export function usageCost(inputTokens: number, outputTokens: number, price: UsdPrice, rate: number): Usage & { yen: number } {
  const usd = (inputTokens * price.inPerMTok + outputTokens * price.outPerMTok) / 1_000_000;
  return { inputTokens, outputTokens, usd, rate, yen: usd * rate };
}

/** 応答の usage を読む。形が違えば null（推計にフォールバック） */
export function readUsage(j: Record<string, unknown>): { inputTokens: number; outputTokens: number } | null {
  const u = j.usage as { input_tokens?: unknown; output_tokens?: unknown } | undefined;
  if (!u || typeof u !== "object") return null;
  const i = Number(u.input_tokens), o = Number(u.output_tokens);
  if (!Number.isFinite(i) || !Number.isFinite(o) || i < 0 || o < 0) return null;
  return { inputTokens: i, outputTokens: o };
}

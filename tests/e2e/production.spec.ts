import { test, expect } from "@playwright/test";

test("18 本番の初回起動（APIキーなし）：設定不足を表示、デモ値なし、投稿・課金0", async ({ page }) => {
  const api: string[] = [];
  page.on("request", (r) => { const u = new URL(r.url()); if (u.pathname.startsWith("/api/")) api.push(`${r.method()} ${u.pathname}`); });
  await page.addInitScript(() => localStorage.setItem("orbit.mode", "production"));
  await page.goto("/");
  await expect(page.getByText("設定不足のため本番を開始できません")).toBeVisible({ timeout: 30_000 });
  await expect(page.getByText("NEXT_PUBLIC_SUPABASE_URL", { exact: false })).toBeVisible();
  const body = await page.locator("body").innerText();
  for (const n of ["24,760", "190,450", "10,856", "限界マーモット"]) expect(body).not.toContain(n);
  expect(api.every((a) => a === "GET /api/health")).toBe(true);
  // /api はログインなしで拒否（未設定時は 503/401）
  const r = await page.request.get("/api/accounts");
  expect([401, 503]).toContain(r.status());
  const j = await r.json();
  expect(JSON.stringify(j)).not.toMatch(/key|secret|token/i);
  // 署名なしの定期実行は拒否
  const tick = await page.request.post("/api/internal/tick", { data: "{}" });
  expect(tick.status()).toBe(403);
});

import { test, expect } from "@playwright/test";

test.use({ reducedMotion: "reduce" });
test("19 代替テキスト・キーボード操作・動きを減らす・色だけに頼らない", async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem("orbit.mode", "demo"));
  await page.goto("/");
  await expect(page.locator("main#main")).toBeVisible({ timeout: 30_000 });
  // 画像はすべて alt を持つ（装飾は空 alt）
  const noAlt = await page.evaluate(() => [...document.images].filter((i) => !i.hasAttribute("alt")).map((i) => i.src));
  expect(noAlt).toEqual([]);
  // アバターは隣に名前の文字があるため装飾扱い（読み上げの重複を避ける）。名前は文字で必ず出す
  for (const row of await page.locator(".acct").all()) await expect(row.locator(".name")).not.toBeEmpty();
  // 意味を持つ画像（ロゴ等）は空でない alt
  const named = await page.evaluate(() => [...document.images].filter((i) => i.alt.trim().length > 0).length);
  expect(named).toBeGreaterThan(0);
  // 動きを減らす：アニメーションが無効
  const anim = await page.evaluate(() => [...document.querySelectorAll("*")].filter((e) => { const s = getComputedStyle(e); return s.animationName !== "none" && parseFloat(s.animationDuration) > 0.01; }).length);
  expect(anim).toBe(0);
  // 増減は記号と数値の文字で示す（色だけでない）
  await expect(page.locator("[data-metric=views]")).toContainText("%");
  // キーボードだけでナビゲーション
  await page.keyboard.press("Tab");
  let reached = false;
  for (let i = 0; i < 30 && !reached; i++) {
    const t = await page.evaluate(() => document.activeElement?.textContent ?? "");
    if (t.includes("投稿予定")) reached = true;
    else await page.keyboard.press("Tab");
  }
  expect(reached).toBe(true);
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(/#\/schedule/);
  // 状態ラベルは文字で示す
  await expect(page.getByTestId("schedule-row").first()).toContainText(/予約|承認|公開|保留|下書き|要確認/);
});

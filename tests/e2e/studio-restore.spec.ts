import { test, expect } from "@playwright/test";

test("AI編集室：閉じて開き直しても、前につくった案と書きかけが戻る", async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem("orbit.mode", "demo"));
  await page.goto("/#/studio");
  await expect(page.locator("main#main")).toBeVisible({ timeout: 30_000 });
  const pick = page.getByTestId("pick-marmot");
  if (await pick.isVisible().catch(() => false)) await pick.click();
  await page.getByTestId("generate").click();
  const first = page.locator(".cand").first();
  await expect(first).toBeVisible();
  const text = (await first.locator("div").first().innerText()).trim();
  await first.getByRole("button", { name: "この案を使う" }).click();
  const editor = page.getByLabel(/本文（/);
  await editor.fill(text + "（書きかけ）");
  await page.reload();
  await expect(page.locator("main#main")).toBeVisible({ timeout: 30_000 });
  if (await pick.isVisible().catch(() => false)) await pick.click();
  // 前につくった案が費用なしで表示される
  await expect(page.getByText("前につくった案（費用はかかりません）")).toBeVisible();
  await expect(page.locator(".cand").first()).toContainText(text.slice(0, 10));
  // 書きかけが戻る
  await expect(page.getByLabel(/本文（/)).toHaveValue(text + "（書きかけ）");
  // 下書きとして保存すると、端末内の書きかけは消える
  await page.getByTestId("save").click();
  await expect(page.locator(".toast")).toContainText("下書きを保存しました");
  expect(await page.evaluate(() => Object.keys(localStorage).filter((k) => k.startsWith("orbit.studio.wip.")).length)).toBe(0);
});

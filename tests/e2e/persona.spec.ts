import { test, expect } from "@playwright/test";

test("人格設定：試し書きで入力が消えず、保存したテーマが AI編集室に出る", async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem("orbit.mode", "demo"));
  await page.goto("/#/accounts");
  await expect(page.locator("main#main")).toBeVisible({ timeout: 30_000 });
  await page.getByRole("button", { name: /限界マーモット/ }).first().click();
  await page.getByLabel("文体").fill("ゆるいひとりごと");
  await page.getByLabel("テーマ1", { exact: true }).fill("仕事のあるある");
  await page.getByRole("button", { name: "試し書き" }).click();
  await expect(page.locator(".preview")).toContainText("仕事のあるある");
  // 試し書きの後も入力が残っている
  await expect(page.getByLabel("文体")).toHaveValue("ゆるいひとりごと");
  await expect(page.getByLabel("テーマ1", { exact: true })).toHaveValue("仕事のあるある");
  await page.getByTestId("save-persona").click();
  await expect(page.locator(".toast")).toContainText("新しい版として保存しました");
  await expect(page.getByLabel("テーマ1", { exact: true })).toHaveValue("仕事のあるある");
  await page.goto("/#/studio");
  await expect(page.getByLabel("テーマ").locator("option", { hasText: "仕事のあるある" })).toHaveCount(1);
});

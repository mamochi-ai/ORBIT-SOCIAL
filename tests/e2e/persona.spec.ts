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

test("数字の欄：空にしても 0 が残らず打ち直せ、離れると範囲内に直る", async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem("orbit.mode", "demo"));
  await page.goto("/#/accounts");
  await expect(page.locator("main#main")).toBeVisible({ timeout: 30_000 });
  await page.getByRole("button", { name: /限界マーモット/ }).first().click();
  const pct = page.getByLabel("テーマ1の比率", { exact: true });
  await pct.click();
  await pct.press("ControlOrMeta+a");
  await pct.press("Backspace");
  await expect(pct).toHaveValue("");
  await pct.pressSequentially("40");
  await expect(pct).toHaveValue("40");
  const interval = page.getByLabel("投稿間隔（分）");
  await interval.fill("");
  await interval.blur();
  await expect(interval).not.toHaveValue("");
  const daily = page.getByLabel("1日の上限（件）");
  await daily.fill("99");
  await daily.blur();
  await expect(daily).toHaveValue("20");
});

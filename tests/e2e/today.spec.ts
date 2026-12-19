import { test, expect } from "@playwright/test";

test("今日の様子：アカウントごとの状態とAI費用が概要に出る", async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem("orbit.mode", "demo"));
  await page.goto("/#/overview");
  await expect(page.locator("main#main")).toBeVisible({ timeout: 30_000 });
  const panel = page.getByTestId("today-panel");
  await expect(panel.getByRole("heading", { name: "今日の様子" })).toBeVisible();
  await expect(panel.getByTestId("today-cost")).toContainText("AI費用（今日）");
  await expect(panel.getByTestId("today-cost")).toContainText("AI費用（今月）");
  await expect(panel.getByText(/次の予約/).first()).toBeVisible();
  // 名前を押すとそのアカウントの設定へ
  await panel.getByRole("button", { name: /限界マーモット/ }).first().click();
  await expect(page).toHaveURL(/#\/accounts/);
});

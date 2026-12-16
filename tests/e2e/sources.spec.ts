import { test, expect } from "@playwright/test";

test("資料URL：許可URLを1行ずつ入れて保存し、AI編集室で取り込める（デモは外部送信なし）", async ({ page }) => {
  const external: string[] = [];
  page.on("request", (r) => {
    const u = new URL(r.url());
    if (u.hostname !== "localhost" && u.protocol.startsWith("http")) external.push(r.url());
  });
  await page.addInitScript(() => localStorage.setItem("orbit.mode", "demo"));
  await page.goto("/#/accounts");
  await expect(page.locator("main#main")).toBeVisible({ timeout: 30_000 });
  await page.getByRole("button", { name: /知らない日本/ }).first().click();
  const allowed = page.getByLabel(/許可URL/);
  await allowed.click();
  await allowed.press("ControlOrMeta+a");
  await allowed.press("Backspace");
  // 区切り（改行・カンマ）を打っても消えない
  await allowed.pressSequentially("https://hougen-japan.com,");
  await expect(allowed).toHaveValue("https://hougen-japan.com,");
  await allowed.press("Enter");
  await allowed.pressSequentially("https://massan.jp");
  await page.getByRole("button", { name: "試し書き" }).click();
  await page.getByTestId("save-persona").click();
  await expect(page.locator(".toast")).toContainText("新しい版として保存しました");

  await page.goto("/#/studio");
  const pick = page.getByTestId("pick-japan");
  if (await pick.isVisible().catch(() => false)) await pick.click();
  // 許可外のサイトは断る
  await page.getByTestId("source-url").fill("https://example.com/a");
  await page.getByTestId("source-fetch").click();
  await expect(page.locator(".toast")).toContainText("許可URL");
  // 許可したサイトは取り込める
  await page.getByTestId("source-url").fill("https://massan.jp/hougen/1");
  await page.getByTestId("source-fetch").click();
  await expect(page.locator(".toast")).toContainText("資料を取り込みました");
  await expect(page.getByLabel("使用する資料").getByText(/massan\.jp の資料/)).toBeVisible();
  expect(external).toEqual([]);
});

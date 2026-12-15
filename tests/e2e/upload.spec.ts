import { test, expect } from "@playwright/test";
test("デモで画像を登録して選択できる", async ({ page }) => {
  await page.goto("/");
  await page.getByTestId("start").click();
  await page.getByRole("button", { name: "AI編集室" }).first().click();
  const acct = page.locator(".mediaPick, button").filter({ hasText: "限界マーモット" }).first();
  if (await acct.isVisible().catch(() => false)) await acct.click();
  await page.getByText("画像を登録する").click();
  // 3000x2000 の PNG をブラウザ内で作る
  const png = await page.evaluate(async () => {
    const c = document.createElement("canvas"); c.width = 3000; c.height = 2000;
    const x = c.getContext("2d")!; x.fillStyle = "#4a3"; x.fillRect(0, 0, 3000, 2000);
    const b: Blob = await new Promise((r) => c.toBlob((bb) => r(bb!), "image/png"));
    return Array.from(new Uint8Array(await b.arrayBuffer()));
  });
  await page.getByTestId("media-file").setInputFiles({ name: "test.png", mimeType: "image/png", buffer: Buffer.from(png) });
  await page.getByLabel(/画像の説明/).fill("緑一色のテスト画像");
  await page.getByLabel("画像の権利").selectOption("owned");
  await page.getByTestId("media-upload").click();
  await expect(page.locator(".toast")).toContainText("画像を登録しました");
  await expect(page.getByLabel(/代替文/)).toHaveValue("緑一色のテスト画像");
});

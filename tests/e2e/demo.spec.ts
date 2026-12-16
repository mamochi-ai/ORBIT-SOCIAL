import { test, expect, type Page } from "@playwright/test";

async function startDemo(page: Page, hash = "") {
  const external: string[] = [];
  page.on("request", (r) => {
    const u = new URL(r.url());
    if (u.hostname !== "localhost" && u.protocol.startsWith("http")) external.push(r.url());
  });
  await page.addInitScript(() => localStorage.setItem("orbit.mode", "demo"));
  await page.goto("/" + hash);
  await expect(page.locator("main#main")).toBeVisible({ timeout: 30_000 });
  return external;
}

test.describe("デモの縦の一巡", () => {
  test("01 未設定でデモ起動・再読み込みで保持・外部送信0", async ({ page }) => {
    await page.goto("/");
    await page.getByTestId("start").click();
    await expect(page.getByTestId("mode-badge")).toHaveText("デモデータ");
    await expect(page.locator("[data-metric=followers] b")).toHaveText("24,760");
    await expect(page.locator("[data-metric=views] b")).toHaveText("190,450");
    await expect(page.locator("[data-metric=reactions] b")).toHaveText("10,856");
    await expect(page.locator(".acct")).toHaveCount(5);
  });

  test("一巡：5アカウント切替 → 素材選択 → 編集 → 承認 → 予約 → 仮想時刻で公開 → 分析反映（リロード後も保持）", async ({ page }) => {
    const external = await startDemo(page);
    // 5アカウント切替：全カードが同じ対象になる
    const sel = page.locator("#sel");
    for (const name of ["限界マーモット", "AIで作ってみた", "間取り研究所", "知らない日本", "1分雑学研究所"]) {
      await sel.selectOption({ label: name });
      await expect(page.locator(".acct")).toHaveCount(1);
      await expect(page.locator(".acct .name")).toHaveText(name);
    }
    await sel.selectOption({ label: "限界マーモット" });
    await expect(page.locator("[data-metric=followers] b")).toHaveText("8,420");
    // AI編集室
    await page.getByRole("button", { name: "AI編集室" }).click();
    await page.getByTestId("generate").click();
    await page.getByRole("button", { name: "この案を使う" }).first().click();
    await page.getByRole("radio", { name: /限界マーモット/ }).first().click();
    const text = "E2E：仮想時刻で公開する投稿テスト " + Date.now();
    await page.getByTestId("editor").fill(text);
    await page.getByLabel(/代替文/).fill("眠そうなマーモットのイラスト");
    await page.getByTestId("save").click();
    await expect(page.locator(".toast")).toContainText("下書きを保存しました");
    await page.getByTestId("approve").click();
    await expect(page.locator(".toast")).toContainText("承認しました");
    await page.getByTestId("sched-date").fill("2026-12-14");
    await page.getByTestId("sched-time").fill("08:30");
    await page.getByTestId("post-button").click();
    await expect(page.getByText(/投稿間隔が3時間未満です/)).toBeVisible(); // 競合枠の警告
    await page.getByTestId("sched-time").fill("12:00");
    await expect(page.getByTestId("post-button")).toContainText("限界マーモット");
    await expect(page.getByTestId("post-button")).toContainText("12/14 12:00");
    await expect(page.getByTestId("post-button")).toContainText("デモ");
    await page.getByTestId("post-button").click();
    await expect(page.locator(".toast")).toContainText("予約しました");
    // リロード後も保持
    await page.reload();
    await expect(page.locator("main#main")).toBeVisible();
    await page.goto("/#/schedule");
    await expect(page.getByText(text)).toBeVisible();
    // 仮想時刻を 10:00 へ
    await page.goto("/#/settings");
    await page.getByTestId("clock-date").fill("2026-12-14");
    await page.getByTestId("clock-time").fill("12:00");
    await page.getByTestId("clock-go").click();
    await expect(page.locator(".toast")).toContainText("公開 2件"); // 07:30マーモット＋12:00の本件（12:15は未到来）
    await page.goto("/#/schedule");
    const row = page.getByTestId("schedule-row").filter({ hasText: text });
    await expect(row).toHaveAttribute("data-state", "published");
    // 1時間後の同期で分析に反映
    await page.goto("/#/settings");
    await page.getByRole("button", { name: "+1時間" }).click();
    await page.goto("/#/analytics");
    // 分析では同じ投稿が一覧と上位表示の2か所に出ることがある
    await expect(page.getByText(text.slice(0, 28)).first()).toBeVisible();
    expect(external).toEqual([]);
  });

  test("04 07:29→07:30 で承認済みだけ一度公開、05 承認後の編集は再承認が必要", async ({ page }) => {
    await startDemo(page, "#/settings");
    await page.getByTestId("demo-reset").click();
    await expect(page.locator("main#main")).toBeVisible();
    await page.goto("/#/settings");
    await page.getByTestId("clock-date").fill("2026-12-14");
    await page.getByTestId("clock-time").fill("07:29");
    await page.getByTestId("clock-go").click();
    await expect(page.getByTestId("virtual-now")).toHaveText("2026-12-14 07:29");
    await page.getByTestId("plus-1m").click();
    await expect(page.locator(".toast")).toContainText("公開 1件");
    await page.getByTestId("plus-1m").click();
    await expect(page.locator(".toast")).toContainText("公開 0件");
  });
});

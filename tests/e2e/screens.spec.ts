import { test, expect } from "@playwright/test";

const SIZES = [[1194, 834], [1024, 768], [820, 1180], [390, 844]] as const;
const PAGES = ["overview", "accounts", "schedule", "studio", "analytics", "experiments", "pitches", "ledger", "settings"];

for (const [w, h] of SIZES) {
  test(`02/03 ${w}x${h}：全画面で横溢れ・画像404なし`, async ({ page }) => {
    const bad: string[] = [];
    page.on("response", (r) => r.status() >= 400 && bad.push(`${r.status()} ${r.url()}`));
    page.on("pageerror", (e) => bad.push(e.message));
    await page.setViewportSize({ width: w, height: h });
    await page.addInitScript(() => localStorage.setItem("orbit.mode", "demo"));
    for (const p of PAGES) {
      await page.goto(`/#/${p}`);
      await expect(page.locator("main#main")).toBeVisible({ timeout: 30_000 });
      await page.waitForTimeout(300);
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
      expect(overflow, `${p} overflow`).toBeLessThanOrEqual(0);
      const broken = await page.evaluate(() => [...document.images].filter((i) => i.complete && i.naturalWidth === 0).map((i) => i.src));
      expect(broken, `${p} broken images`).toEqual([]);
      await page.screenshot({ path: `docs/screenshots/${p}-${w}x${h}.png`, fullPage: true });
    }
    expect(bad).toEqual([]);
  });
}

// 4画面幅のスクリーンショット（デモ）。使い方: node scripts/shots.mjs [baseURL] [outDir] [pages...]
import { chromium } from "playwright";
const base = process.argv[2] ?? "http://localhost:3000";
const out = process.argv[3] ?? "docs/screenshots";
const pages = process.argv.slice(4).length ? process.argv.slice(4) : ["overview"];
const sizes = [[1194, 834], [1024, 768], [820, 1180], [390, 844]];
const b = await chromium.launch({ executablePath: process.env.PW_CHROMIUM ?? "/opt/pw-browsers/chromium" });
const errors = [];
for (const [w, h] of sizes) {
  const ctx = await b.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: 1 });
  await ctx.addInitScript(() => localStorage.setItem("orbit.mode", "demo"));
  const p = await ctx.newPage();
  p.on("response", (r) => { if (r.status() >= 400) errors.push(`${r.status()} ${r.url()}`); });
  p.on("pageerror", (e) => errors.push("pageerror " + e.message));
  for (const name of pages) {
    await p.goto(`${base}/#/${name}`);
    await p.waitForSelector("main#main", { timeout: 30000 });
    await p.waitForTimeout(600);
    const overflow = await p.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    if (overflow > 0) errors.push(`overflow ${name} ${w}: ${overflow}px`);
    await p.screenshot({ path: `${out}/${name}-${w}x${h}.png`, fullPage: true });
  }
  await ctx.close();
}
await b.close();
console.log(errors.length ? errors.join("\n") : "no errors");

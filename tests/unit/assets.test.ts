/** 付属素材45点：ID・パス・用途の一致、参照の網羅、絵文字の不使用 */
import { describe, expect, it } from "vitest";
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import path from "node:path";
import { ASSETS, assetSrc } from "@/domain/assets";

const root = path.resolve(__dirname, "../..");
const walk = (d: string): string[] => readdirSync(d).flatMap((f) => (statSync(path.join(d, f)).isDirectory() ? walk(path.join(d, f)) : [path.join(d, f)]));
const sources = [...walk(path.join(root, "src")), ...walk(path.join(root, "app"))].filter((f) => /\.(tsx?|css)$/.test(f));

describe("付属素材", () => {
  const ids = Object.keys(ASSETS);
  it("45点が assets.json と同じIDで、すべて public/orbit に存在する", () => {
    const manifest = JSON.parse(readFileSync(path.join(root, "design/assets.json"), "utf8")) as { assets?: { id: string; path?: string }[] } | { id: string }[];
    const list = Array.isArray(manifest) ? manifest : manifest.assets ?? [];
    expect(ids.length).toBe(45);
    expect(new Set(list.map((a) => a.id))).toEqual(new Set(ids));
    for (const id of ids) {
      expect(assetSrc(id as keyof typeof ASSETS)).toBe(`/orbit/${id}.webp`);
      expect(existsSync(path.join(root, "public/orbit", `${id}.webp`)), id).toBe(true);
    }
  });
  it("45点すべてが画面のどこかで使われている", () => {
    const all = sources.map((f) => readFileSync(f, "utf8")).join("\n");
    const unused = ids.filter((id) => !new RegExp(`["'\`]${id}["'\`]`).test(all) && !all.includes(`/orbit/${id}.webp`));
    expect(unused).toEqual([]);
  });
  it("画面のソースに絵文字を使わない（素材の置き換え禁止）", () => {
    const emoji = /\p{Extended_Pictographic}/u;
    const hits = sources.filter((f) => emoji.test(readFileSync(f, "utf8"))).map((f) => path.relative(root, f));
    expect(hits).toEqual([]);
  });
  it("外部の画像URLを参照しない", () => {
    const hits = sources.filter((f) => /https?:\/\/[^"'\s]+\.(png|jpe?g|webp|svg|gif)/.test(readFileSync(f, "utf8"))).map((f) => path.relative(root, f));
    expect(hits).toEqual([]);
  });
  it("ラベルずれの10点は画像の内容どおりのラベルで使う（所有者の決定）", () => {
    const expected: Record<string, string> = {
      login: "ログイン", setup: "初期設定", register: "新規登録", persona: "人格設定", empty: "投稿なし",
      collecting: "集計中", discover: "ジャンル発掘", experiment: "A/Bテスト", monetized: "収益化達成", quota: "API上限警告",
    };
    for (const [id, label] of Object.entries(expected)) expect(ASSETS[id as keyof typeof ASSETS].label, id).toBe(label);
  });
});

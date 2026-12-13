"use client";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { useOrbit, type Page } from "./state";
import { Img, Notice } from "./kit";
import { jstLong, jstTime } from "@/domain/time";
import type { AssetId } from "@/domain/assets";

const NAV: [Page, string][] = [["overview", "概要"], ["accounts", "アカウント"], ["schedule", "投稿予定"], ["studio", "AI編集室"]];
const MORE: [Page, string, AssetId][] = [
  ["analytics", "分析", "analytics"], ["experiments", "実験", "experiment"], ["pitches", "企画", "launch"], ["ledger", "収支", "revenue"], ["settings", "設定", "setup"],
];
export const TITLES: Record<Page, string> = {
  overview: "運用ダッシュボード", accounts: "アカウント", schedule: "投稿予定", studio: "AI編集室", analytics: "分析", experiments: "実験",
  pitches: "企画", ledger: "収支", settings: "設定",
};

export function Shell({ children }: { children: ReactNode }) {
  const { page, go, accounts, selected, select, client, workspace, online } = useOrbit();
  const [open, setOpen] = useState(false);
  const moreRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent | KeyboardEvent) => {
      if (e instanceof KeyboardEvent ? e.key === "Escape" : !moreRef.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("mousedown", close);
    document.addEventListener("keydown", close);
    return () => {
      document.removeEventListener("mousedown", close);
      document.removeEventListener("keydown", close);
    };
  }, [open]);
  useEffect(() => {
    document.title = `ORBIT SOCIAL • ${TITLES[page]}`;
  }, [page]);
  const now = client.now();
  const isDemo = client.mode === "demo";
  return (
    <>
      <a href="#main" className="sr-only">本文へ移動</a>
      <header>
        <div className="name">
          <Img id="logo" className="logo" alt="" decorative />
          <strong>ORBIT <span>SOCIAL</span></strong>
        </div>
        <nav className="main" aria-label="メイン">
          {NAV.map(([p, label]) => (
            <button key={p} className={page === p ? "on" : ""} aria-current={page === p ? "page" : undefined} onClick={() => go(p)}>
              {label}
            </button>
          ))}
        </nav>
        <div className="row" style={{ gap: 8 }}>
          <div className="more" ref={moreRef}>
            <button aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen((o) => !o)} className={MORE.some(([p]) => p === page) ? "on" : ""}>
              その他 ▾
            </button>
            {open && (
              <div className="menu" role="menu">
                {MORE.map(([p, label, icon]) => (
                  <button key={p} role="menuitem" onClick={() => { setOpen(false); go(p); }} aria-current={page === p ? "page" : undefined}>
                    <Img id={icon} decorative />
                    {label}
                  </button>
                ))}
              </div>
            )}
          </div>
          <small className={`pill ${isDemo ? "demo" : "prod"}`} title={isDemo ? "外部送信なしのデモ表示です" : "本番データ"} data-testid="mode-badge">
            {isDemo ? "デモデータ" : "本番"}
          </small>
        </div>
      </header>
      <main id="main">
        {!online && (
          <div className="mt">
            <Notice icon="offline">オフラインです。下書きの編集のみ可能で、復帰しても自動では送信しません。</Notice>
          </div>
        )}
        {workspace.globalStop && (
          <div className="mt">
            <Notice icon="paused">
              自動化は全体停止中です（{workspace.stopReason ?? "手動停止"}）。予約投稿は送信されません。<button className="link" onClick={() => go("settings")}>設定で再開 ›</button>
            </Notice>
          </div>
        )}
        <section className="title">
          <div>
            <h1>{TITLES[page]}</h1>
            <p>
              {jstLong(now)}
              {isDemo && `　仮想時刻 ${jstTime(now)}`}
            </p>
          </div>
          <select aria-label="分析アカウント" id="sel" value={selected ?? ""} onChange={(e) => select(e.target.value || null)}>
            <option value="">すべてのアカウント</option>
            {accounts.map((a) => (
              <option key={a.id} value={a.id}>{a.name}</option>
            ))}
          </select>
        </section>
        {children}
        <footer className="foot">
          <Img id="favicon" decorative />
          ORBIT SOCIAL　{isDemo ? "デモ表示：外部への送信・課金は行いません" : "本番"}
        </footer>
      </main>
    </>
  );
}

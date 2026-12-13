"use client";
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import type { OrbitClient } from "@/client/api";
import { ClientError } from "@/client/api";
import type { Account, Workspace } from "@/domain/types";

export type Page = "overview" | "accounts" | "schedule" | "studio" | "analytics" | "experiments" | "pitches" | "ledger" | "settings";
export const PAGES: Page[] = ["overview", "accounts", "schedule", "studio", "analytics", "experiments", "pitches", "ledger", "settings"];

interface Ctx {
  client: OrbitClient;
  workspace: Workspace;
  accounts: Account[];
  selected: string | null;
  select: (id: string | null) => void;
  days: 7 | 30;
  setDays: (d: 7 | 30) => void;
  page: Page;
  param: string | null;
  go: (p: Page, param?: string) => void;
  version: number;
  refresh: () => void;
  toast: (msg: string, kind?: "ok" | "bad") => void;
  run: <T>(fn: () => Promise<T>, okMsg?: string) => Promise<T | undefined>;
  online: boolean;
}
const C = createContext<Ctx | null>(null);
export const useOrbit = () => {
  const c = useContext(C);
  if (!c) throw new Error("OrbitProvider missing");
  return c;
};

function readHash(): { page: Page; param: string | null } {
  const h = typeof location === "undefined" ? "" : location.hash.replace(/^#\/?/, "");
  const [p, param] = h.split("/");
  return { page: (PAGES as string[]).includes(p ?? "") ? (p as Page) : "overview", param: param ? decodeURIComponent(param) : null };
}

export function OrbitProvider({ client, children }: { client: OrbitClient; children: ReactNode }) {
  const [workspace, setWs] = useState<Workspace | null>(null);
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [selected, select] = useState<string | null>(null);
  const [days, setDays] = useState<7 | 30>(7);
  const [{ page, param }, setRoute] = useState(readHash);
  const [version, setVersion] = useState(0);
  const [toastMsg, setToast] = useState<{ msg: string; kind: "ok" | "bad" } | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [online, setOnline] = useState(true);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const refresh = useCallback(() => setVersion((v) => v + 1), []);
  const toast = useCallback((msg: string, kind: "ok" | "bad" = "ok") => {
    setToast({ msg, kind });
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => setToast(null), 4200);
  }, []);
  const run = useCallback(
    async <T,>(fn: () => Promise<T>, okMsg?: string) => {
      try {
        const out = await fn();
        if (okMsg) toast(okMsg);
        refresh();
        return out;
      } catch (e) {
        toast(e instanceof ClientError ? e.message : `エラー：${(e as Error).message}`, "bad");
        refresh();
        return undefined;
      }
    },
    [toast, refresh],
  );

  useEffect(() => {
    const on = () => setRoute(readHash());
    window.addEventListener("hashchange", on);
    const net = () => setOnline(navigator.onLine);
    net();
    window.addEventListener("online", net);
    window.addEventListener("offline", net);
    return () => {
      window.removeEventListener("hashchange", on);
      window.removeEventListener("online", net);
      window.removeEventListener("offline", net);
    };
  }, []);

  useEffect(() => {
    let alive = true;
    Promise.all([client.api.workspace(), client.api.accounts()])
      .then(([w, a]) => {
        if (!alive) return;
        setWs(w);
        setAccounts(a);
        setLoadError(null);
      })
      .catch((e) => alive && setLoadError(e instanceof ClientError ? e.message : String(e)));
    return () => {
      alive = false;
    };
  }, [client, version]);

  const go = useCallback((p: Page, prm?: string) => {
    const h = `#/${p}${prm ? "/" + encodeURIComponent(prm) : ""}`;
    if (location.hash !== h) location.hash = h;
    else setRoute(readHash());
    window.scrollTo(0, 0);
  }, []);

  const value = useMemo(
    () => (workspace ? { client, workspace, accounts, selected, select, days, setDays, page, param, go, version, refresh, toast, run, online } : null),
    [client, workspace, accounts, selected, days, page, param, go, version, refresh, toast, run, online],
  );
  if (loadError) return <LoadError message={loadError} />;
  if (!value) return <p className="sr-only" role="status">読み込み中</p>;
  return (
    <C.Provider value={value}>
      {children}
      {toastMsg && (
        <div className={`toast ${toastMsg.kind === "bad" ? "bad" : ""}`} role={toastMsg.kind === "bad" ? "alert" : "status"}>
          {toastMsg.msg}
        </div>
      )}
    </C.Provider>
  );
}

function LoadError({ message }: { message: string }) {
  return (
    <main style={{ paddingTop: 40 }}>
      <div className="notice bad" role="alert">
        <div>
          <b>データを読み込めませんでした</b>
          <p>{message}</p>
          <p>本番接続に失敗した場合でも、デモの値は表示しません。設定画面の「設定不足」を確認してください。</p>
        </div>
      </div>
    </main>
  );
}

/** 非同期読み込み */
export function useLoad<T>(fn: () => Promise<T>, deps: unknown[]): { data: T | null; error: string | null; loading: boolean } {
  const [s, set] = useState<{ data: T | null; error: string | null; loading: boolean }>({ data: null, error: null, loading: true });
  useEffect(() => {
    let alive = true;
    set((x) => ({ ...x, loading: true }));
    fn()
      .then((data) => alive && set({ data, error: null, loading: false }))
      .catch((e) => alive && set({ data: null, error: e instanceof ClientError ? e.message : String(e), loading: false }));
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);
  return s;
}

export const newRequestId = () => (globalThis.crypto?.randomUUID?.() ?? String(Math.random()).slice(2) + Date.now()).replace(/-/g, "");

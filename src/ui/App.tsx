"use client";
import { useEffect, useState } from "react";
import type { OrbitClient } from "@/client/api";
import { createDemoClient } from "@/client/demoClient";
import { createHttpClient } from "@/client/httpClient";
import { OrbitProvider, useOrbit } from "./state";
import { Shell } from "./Shell";
import { Img } from "./kit";
import { Overview } from "./pages/Overview";
import { Onboarding, type ConfigStatus } from "./pages/Onboarding";
import { Accounts } from "./pages/Accounts";
import { Schedule } from "./pages/Schedule";
import { Studio } from "./pages/Studio";
import { Analytics } from "./pages/Analytics";
import { Experiments } from "./pages/Experiments";
import { Pitches } from "./pages/Pitches";
import { Ledger } from "./pages/Ledger";
import { Settings } from "./pages/Settings";

const MODE_KEY = "orbit.mode";

function Pages() {
  const { page } = useOrbit();
  switch (page) {
    case "overview": return <Overview />;
    case "accounts": return <Accounts />;
    case "schedule": return <Schedule />;
    case "studio": return <Studio />;
    case "analytics": return <Analytics />;
    case "experiments": return <Experiments />;
    case "pitches": return <Pitches />;
    case "ledger": return <Ledger />;
    case "settings": return <Settings />;
  }
}

export default function App() {
  const [splash, setSplash] = useState(true);
  const [mode, setMode] = useState<"demo" | "production" | null | undefined>(undefined);
  const [client, setClient] = useState<OrbitClient | null>(null);
  const [needsSetup, setNeedsSetup] = useState(false);
  const [config, setConfig] = useState<ConfigStatus | null>(null);

  useEffect(() => {
    const reduce = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    const t = setTimeout(() => setSplash(false), reduce ? 0 : 700);
    setMode((localStorage.getItem(MODE_KEY) as "demo" | "production" | null) ?? null);
    if ("serviceWorker" in navigator && location.protocol === "https:") navigator.serviceWorker.register("/sw.js").catch(() => undefined);
    return () => clearTimeout(t);
  }, []);

  useEffect(() => {
    let alive = true;
    if (mode === "demo") createDemoClient().then((c) => alive && setClient(c));
    if (mode === "production") {
      fetch("/api/health")
        .then((r) => r.json())
        .then(async (j: { data: ConfigStatus }) => {
          if (!alive) return;
          setConfig(j.data);
          if (!j.data.ready || !j.data.signedIn) return setNeedsSetup(true);
          const c = createHttpClient();
          const ws = await c.api.workspace().catch(() => null);
          if (!alive) return;
          if (!ws) setNeedsSetup(true);
          else setClient(c);
        })
        .catch(() => alive && (setConfig({ ready: false, signedIn: false, missing: ["/api/health に接続できません"], threads: false, ai: false, cron: false }), setNeedsSetup(true)));
    }
    return () => {
      alive = false;
    };
  }, [mode]);

  if (splash || mode === undefined)
    return (
      <div className="splash" role="status" aria-label="ORBIT SOCIAL を起動中">
        <Img id="splash" alt="ORBIT SOCIAL" />
      </div>
    );
  if (mode === null || (mode === "production" && needsSetup))
    return (
      <Onboarding
        initialMode={mode}
        config={config}
        onChoose={(m) => {
          localStorage.setItem(MODE_KEY, m);
          setNeedsSetup(false);
          setClient(null);
          setMode(m);
        }}
        onProductionReady={() => {
          setNeedsSetup(false);
          setClient(createHttpClient());
        }}
      />
    );
  if (!client)
    return (
      <div className="splash" role="status" aria-label="読み込み中">
        <Img id="collecting" alt="読み込み中" className="icon112" />
      </div>
    );
  return (
    <OrbitProvider client={client}>
      <Shell>
        <Pages />
      </Shell>
    </OrbitProvider>
  );
}

export const switchMode = (m: "demo" | "production" | null) => {
  if (m) localStorage.setItem(MODE_KEY, m);
  else localStorage.removeItem(MODE_KEY);
  location.hash = "";
  location.reload();
};

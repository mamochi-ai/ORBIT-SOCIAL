/** デモ：外部接続なし。IndexedDB＋擬似時計で完結。 */
import { MemoryRepo } from "@/core/memoryRepo";
import { OrbitService } from "@/core/service";
import { OrbitError } from "@/domain/errors";
import { FakeClock, MIN } from "@/domain/time";
import { buildDemoSnapshot, DEMO_OWNER, DEMO_START } from "@/demo/seed";
import { DemoFeed, DemoPageFetcher, DemoMediaStore, DemoSecretStore, DemoTextGenerator, FakeOAuth, FakeThreads } from "@/demo/fakes";
import { clearDemo, loadDemo, saveDemo } from "@/demo/store";
import type { Api, ApiMethod, OrbitClient } from "./api";
import { ClientError } from "./api";

const READ_ONLY = new Set<ApiMethod>([
  "workspace", "accounts", "persona", "personaHistory", "board", "revisions", "sources", "media", "previewCsv", "dashboard",
  "insights", "insightsCsv", "experiments", "evaluateExperiment", "pitches", "ledger", "budgetStatus", "auditLog", "trialWrite",
]);

export async function createDemoClient(): Promise<OrbitClient> {
  const saved = await loadDemo();
  const clock = new FakeClock(saved?.clock ?? Date.parse(DEMO_START));
  const repo = new MemoryRepo(saved?.snapshot ?? buildDemoSnapshot(), () => clock.now().toISOString());
  const provider = new FakeThreads(clock);
  provider.remote = (saved?.remote as FakeThreads["remote"]) ?? [];
  const media = new DemoMediaStore();
  const svc = new OrbitService({
    repo, clock, ownerId: DEMO_OWNER, actor: "owner", mode: "demo",
    adapters: { provider, oauth: new FakeOAuth(), secrets: new DemoSecretStore(), text: new DemoTextGenerator(), image: null, media, feed: new DemoFeed(), page: new DemoPageFetcher() },
  });
  let queue = Promise.resolve();
  const persist = () => {
    queue = queue.then(() => saveDemo({ schema: 1, snapshot: repo.snapshot(), clock: clock.now().getTime(), remote: provider.remote, savedAt: Date.now() })).catch(() => undefined);
    return queue;
  };
  if (!saved) await persist();

  const api = new Proxy({} as Api, {
    get(_t, name: string) {
      return async (...args: unknown[]) => {
        const fn = (svc as unknown as Record<string, (...a: unknown[]) => Promise<unknown>>)[name];
        if (typeof fn !== "function") throw new Error(`unknown method ${name}`);
        try {
          const out = await fn.apply(svc, args);
          if (!READ_ONLY.has(name as ApiMethod)) await persist();
          return structuredClone(out);
        } catch (e) {
          if (!READ_ONLY.has(name as ApiMethod)) await persist();
          if (e instanceof OrbitError) throw new ClientError({ code: e.code, message: e.message, retryable: e.retryable, details: e.details });
          throw e;
        }
      };
    },
  });

  return {
    mode: "demo",
    api,
    now: () => clock.now(),
    demo: {
      now: () => clock.now(),
      /** 毎分ワーカーを模擬：期限・再試行時刻ごとに時計を進めて tick */
      async advanceTo(iso: string) {
        const target = Date.parse(iso);
        const total = { published: 0, held: 0, unknown: 0 };
        for (let guard = 0; guard < 500; guard++) {
          const cur = clock.now().getTime();
          if (cur >= target) break;
          const snap = repo.snapshot();
          const points = [
            ...snap.posts.filter((p) => p.state === "scheduled" && p.scheduledAt).map((p) => Date.parse(p.scheduledAt!)),
            ...snap.deliveries.filter((d) => d.nextAttemptAt).map((d) => Date.parse(d.nextAttemptAt!)),
          ].filter((t) => t > cur && t <= target);
          const next = points.length ? Math.min(...points) : target;
          clock.set(Math.max(next, cur + MIN > target ? target : next));
          const r = await svc.tick("demo-worker");
          total.published += r.published;
          total.held += r.held;
          total.unknown += r.unknown;
        }
        clock.set(target);
        const r = await svc.tick("demo-worker");
        total.published += r.published;
        total.held += r.held;
        total.unknown += r.unknown;
        await persist();
        return total;
      },
      async reset() {
        await clearDemo();
      },
      inject: (f) => provider.failures.push(f),
      networkSends: () => 0,
      mockPublishRequests: () => provider.publishRequests,
    },
  };
}

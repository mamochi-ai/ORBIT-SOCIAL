import { MemoryRepo } from "@/core/memoryRepo";
import { OrbitService } from "@/core/service";
import { DeliveryWorker } from "@/core/worker";
import { FakeClock } from "@/domain/time";
import { buildDemoSnapshot, DEMO_OWNER, DEMO_START } from "@/demo/seed";
import { DemoFeed, DemoPageFetcher, DemoMediaStore, DemoSecretStore, DemoTextGenerator, FakeOAuth, FakeThreads } from "@/demo/fakes";
import type { Adapters } from "@/core/providers";

export function demoEnv(at = DEMO_START) {
  const clock = new FakeClock(Date.parse(at));
  const repo = new MemoryRepo(buildDemoSnapshot(), () => clock.now().toISOString());
  const provider = new FakeThreads(clock);
  const media = new DemoMediaStore();
  const adapters: Adapters = { provider, oauth: new FakeOAuth(), secrets: new DemoSecretStore(), text: new DemoTextGenerator(), image: null, media, feed: new DemoFeed(), page: new DemoPageFetcher() };
  const svc = new OrbitService({ repo, adapters, clock, ownerId: DEMO_OWNER, actor: "owner", mode: "demo" });
  const worker = (r = repo) => new DeliveryWorker(r, adapters, clock);
  return { clock, repo, provider, media, adapters, svc, worker };
}

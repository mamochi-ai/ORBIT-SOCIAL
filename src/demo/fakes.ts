/**
 * 外部接続なしの模擬アダプター（デモ・テスト用）。ネットワーク通信は一切行わない。
 * 障害注入（failures）で認可切れ・画像失敗・一時障害・応答途切れを再現できる。
 */
import { ProviderError, type FeedFetcher, type PageFetcher, type ImageGenerator, type MediaStore, type OAuthProvider, type PostMetrics, type ProviderCredential, type ProviderErrorKind, type PublishInput, type PublishProvider, type RemotePost, type SecretStore, type TextGenerator } from "@/core/providers";
import type { Clock } from "@/domain/time";
import { HOUR } from "@/domain/time";
import { contentHash } from "@/domain/text";
import type { DraftCandidate } from "@/domain/generation";
import { hostAllowed } from "@/domain/rss";
import { OrbitError } from "@/domain/errors";

const h = (s: string) => parseInt(contentHash(s).slice(0, 8), 16);

type Op = "createContainer" | "containerStatus" | "publish" | "recentPosts" | "postMetrics";
export interface InjectedFailure {
  op: Op;
  kind: ProviderErrorKind | "ambiguous_after_publish";
  retryAfterMs?: number;
}

export class FakeThreads implements PublishProvider {
  readonly id = "threads" as const;
  remote: (RemotePost & { userId: string; containerId: string })[] = [];
  containers = new Map<string, { userId: string; input: PublishInput; status: "FINISHED" | "IN_PROGRESS" | "ERROR" }>();
  failures: InjectedFailure[] = [];
  publishRequests = 0;
  calls: string[] = [];
  constructor(private clock: Clock) {}

  private maybeFail(op: Op) {
    const i = this.failures.findIndex((f) => f.op === op);
    if (i < 0) return null;
    const f = this.failures.splice(i, 1)[0]!;
    if (f.kind === "ambiguous_after_publish") return f; // 公開は成立したが応答が途切れる
    throw new ProviderError(f.kind, `模擬障害: ${f.kind}`, f.retryAfterMs ?? null);
  }
  async me(cred: ProviderCredential) {
    return { id: cred.remoteUserId, username: "demo_" + cred.remoteUserId.slice(-4) };
  }
  async createContainer(cred: ProviderCredential, input: PublishInput) {
    this.calls.push("createContainer");
    this.maybeFail("createContainer");
    if (input.imageUrl === "broken") throw new ProviderError("media", "画像を取得できません");
    const containerId = "c_" + (this.containers.size + 1) + "_" + h(input.text).toString(36);
    this.containers.set(containerId, { userId: cred.remoteUserId, input, status: "FINISHED" });
    return { containerId };
  }
  async containerStatus(_cred: ProviderCredential, containerId: string) {
    this.calls.push("containerStatus");
    this.maybeFail("containerStatus");
    return this.containers.get(containerId)?.status ?? "EXPIRED";
  }
  async publish(cred: ProviderCredential, containerId: string) {
    this.calls.push("publish");
    this.publishRequests++;
    const f = this.maybeFail("publish");
    const c = this.containers.get(containerId);
    if (!c) throw new ProviderError("permanent", "コンテナがありません");
    if (c.userId !== cred.remoteUserId) throw new ProviderError("account_mismatch", "認可先が一致しません");
    const remoteId = "t_" + (this.remote.length + 1) + "_" + h(containerId).toString(36);
    this.remote.push({ remoteId, text: c.input.text, createdAt: this.clock.now().toISOString(), userId: cred.remoteUserId, containerId });
    if (f) throw new ProviderError("ambiguous", "応答が途切れました");
    return { remoteId };
  }
  async recentPosts(cred: ProviderCredential, sinceIso: string) {
    this.maybeFail("recentPosts");
    return this.remote.filter((r) => r.userId === cred.remoteUserId && r.createdAt >= sinceIso);
  }
  async postMetrics(_cred: ProviderCredential, remoteId: string): Promise<PostMetrics> {
    this.maybeFail("postMetrics");
    const r = this.remote.find((x) => x.remoteId === remoteId);
    const age = r ? Math.max(1, (this.clock.now().getTime() - Date.parse(r.createdAt)) / HOUR) : 72;
    const base = 600 + (h(remoteId) % 900);
    const grow = Math.min(1, Math.log10(1 + age) / Math.log10(73));
    const views = Math.round(base * grow);
    const reactions = Math.round(views * (0.04 + (h(remoteId + "r") % 40) / 1000));
    return { views, likes: Math.round(reactions * 0.7), replies: Math.round(reactions * 0.1), reposts: Math.round(reactions * 0.12), quotes: reactions - Math.round(reactions * 0.7) - Math.round(reactions * 0.1) - Math.round(reactions * 0.12) };
  }
  baseline = new Map<string, { followers: number; views: number }>();
  async accountMetrics(cred: ProviderCredential, date: string) {
    const b = this.baseline.get(cred.remoteUserId) ?? { followers: 1000, views: 1500 };
    const n = h(cred.remoteUserId + date);
    const posted = this.remote.filter((r) => r.userId === cred.remoteUserId).length;
    return { followers: b.followers + 20 + (n % 40) + posted * 3, views: Math.round(b.views * (0.8 + (n % 40) / 100)) };
  }
}

/** デモ用：secretRef から模擬資格情報を返す（実トークンは扱わない） */
export class DemoSecretStore implements SecretStore {
  private extra = new Map<string, ProviderCredential & { expiresAt: string | null }>();
  async put(_owner: string, v: ProviderCredential & { expiresAt: string | null }) {
    const ref = "demo:" + v.remoteUserId;
    this.extra.set(ref, v);
    return ref;
  }
  async get(_owner: string, ref: string) {
    if (this.extra.has(ref)) return this.extra.get(ref)!;
    if (!ref.startsWith("demo:")) return null;
    return { accessToken: "demo-token", remoteUserId: ref.slice(5), expiresAt: null };
  }
  async remove(_owner: string, ref: string) {
    this.extra.delete(ref);
  }
}

export class FakeOAuth implements OAuthProvider {
  authorizeUrl(state: string, redirectUri: string) {
    return `${redirectUri}?code=demo-code&state=${encodeURIComponent(state)}`;
  }
  async exchangeCode(code: string) {
    if (code !== "demo-code") throw new ProviderError("auth", "invalid code");
    return { accessToken: "demo-token", expiresInSec: 60 * 24 * 3600, userId: "9000000001", scopes: ["threads_basic", "threads_content_publish"] };
  }
  async refresh(t: string) {
    return { accessToken: t, expiresInSec: 60 * 24 * 3600 };
  }
}

/** デモ用の画像保存：付属素材は /orbit/ を参照、アップロードは data URL（ブラウザ内のみ） */
export class DemoMediaStore implements MediaStore {
  failKeys = new Set<string>();
  async put(_owner: string, bytes: Uint8Array, mime: string) {
    let bin = "";
    for (const b of bytes) bin += String.fromCharCode(b);
    const key = `data:${mime};base64,${btoa(bin)}`;
    return { objectKey: key, sha256: contentHash(key) };
  }
  async signedUrl(_owner: string, key: string) {
    if (this.failKeys.has(key)) return "broken";
    return key;
  }
  async publicPreviewUrl(_owner: string, key: string) {
    return key;
  }
}

/** デモの文章生成：外部送信なし・0円。人格の語り口に沿った定型から3案を組み立てる */
export class DemoTextGenerator implements TextGenerator {
  readonly label = "デモ生成（外部送信なし・0円）";
  maxEstimateYen() {
    return 0;
  }
  async generate(prompt: { system: string; user: string }) {
    const u = JSON.parse(prompt.user) as { media: string; theme: string; memo: string; sources: { id: string; title: string }[]; tone: string };
    const seed = h(u.media + u.theme + u.memo + prompt.user.length);
    const theme = u.theme || "今日のこと";
    const src = u.sources[0];
    const bank = DEMO_LINES[u.media] ?? DEMO_LINES.default!;
    const pick = (i: number) => bank[(seed + i * 7) % bank.length]!;
    const angles = ["共感", "問いかけ", "小さな発見"];
    const candidates: DraftCandidate[] = angles.map((angle, i) => ({
      text: `${pick(i).replace("{theme}", theme)}${src && i === 2 ? `（参考：${src.title}）` : ""}`,
      angle,
      sourceIds: src && i === 2 ? [src.id] : [],
      imageBrief: `${theme}の一場面`,
      alt: `${u.media}の${theme}を表す画像`,
      flags: src && i === 2 ? ["出典の範囲を確認"] : [],
      notes: [],
    }));
    return { raw: JSON.stringify({ candidates }), costYen: 0 };
  }
}

export const DEMO_LINES: Record<string, string[]> = {
  限界マーモット: [
    "{theme}の朝、気合いより先に眠気が出勤してくる。",
    "{theme}について考えてたら、もう昼休みが終わってた。",
    "{theme}のあとは、心のシャッターを半分だけ下ろして帰る。",
    "今日の{theme}、ため息の回数だけは自己ベスト。",
    "{theme}の前に深呼吸。三回目で諦めがつく。",
  ],
  AIで作ってみた: [
    "{theme}を試作中。うまくいった所より、詰まった所を残しておく。",
    "iPadで{theme}。今日はボタン1つ動いたら勝ちにする。",
    "{theme}、あなたなら最初に何を作りますか？",
    "{theme}の制作メモ：設定を1つ変えたら挙動が変わった。理由はまだ調査中。",
  ],
  間取り研究所: [
    "{theme}なら、机は窓際とソファ横のどちらに置きますか？",
    "{theme}：通り道を先に決めると、家具の位置が自然に決まる気がします。",
    "{theme}のとき、照明をひとつ増やすならどこに？",
  ],
  知らない日本: [
    "{theme}。誰もいない道に、朝の光だけが先に着いていた。",
    "{theme}の写真を整理していたら、静かな季節の音がした。",
    "{theme}。名前の知らない坂道に、季節が少しだけ残っていた。",
  ],
  "1分雑学研究所": [
    "{theme}クイズ：答えを予想してから続きを読んでください。",
    "{theme}について、出典を確認できた範囲で一つだけ紹介します。",
    "今日の{theme}、あなたはいくつ知っていましたか？",
  ],
  default: ["{theme}について、今日の気づきを一つ。", "{theme}、あなたはどう思いますか？", "{theme}の小さな記録。"],
};

/** デモ用の資料URL取得。外部へは送信せず、許可ホストの確認だけ本番と同じに行う */
export class DemoPageFetcher implements PageFetcher {
  async fetch(url: string, allowedHosts: string[]) {
    if (!hostAllowed(url, allowedHosts)) throw new OrbitError("forbidden", `許可URLにないサイトへは取りに行きません（${new URL(url).hostname}）`);
    const host = new URL(url).hostname;
    return {
      finalUrl: url,
      html: `<html><head><title>${host} の資料（デモ）</title><meta name="description" content="デモ用の資料です。外部には接続していません。"></head><body><main><h1>${host} の資料（デモ）</h1><p>この地域では、あいさつの言葉に土地ごとの言い回しがあります。</p><p>同じ言葉でも、使う場面や相手によって意味合いが変わることがあります。</p></main></body></html>`,
    };
  }
}

export class DemoFeed implements FeedFetcher {
  async fetch(url: string) {
    const base = url.replace(/\/rss$/, "");
    return `<?xml version="1.0"?><rss><channel><title>demo</title>
<item><title>iPadだけで家計簿アプリを作った記録</title><link>${base}/n/demo001</link><guid>${base}/n/demo001</guid><description>制作の手順と詰まったところをまとめました。</description></item>
<item><title>ショートカットで毎朝の作業を短くした話</title><link>${base}/n/demo002</link><guid>${base}/n/demo002</guid><description>3つの手順を1つにまとめた試行錯誤の記録です。</description></item>
</channel></rss>`;
  }
}

export class NoImageGenerator implements ImageGenerator {
  readonly label = "未設定";
  maxEstimateYen() {
    return null;
  }
  async generate(): Promise<never> {
    throw new ProviderError("permanent", "画像生成は未設定です");
  }
}

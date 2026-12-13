/**
 * デモデータ（決定的に生成）。参照画面の数値（7日間：フォロワー24,760／増加+1,110／閲覧190,450／反応10,856）と一致させる。
 * デモの保存先はブラウザ内（IndexedDB）のみで、本番DBとは分離。
 */
import type { Account, AccountDaily, Experiment, LedgerEntry, Media, Persona, PersonaRules, Pitch, Post, PostSnapshot, Recommendation, Revision, Workspace, Connection, Assignment, Source } from "@/domain/types";
import type { Snapshot } from "@/core/memoryRepo";
import { addDays, fromJst, HOUR, DAY } from "@/domain/time";
import { contentHash } from "@/domain/text";
import { PROMPT_VERSION } from "@/domain/generation";

export const DEMO_OWNER = "00000000-0000-4000-8000-0000000000de";
export const DEMO_START = "2026-12-13T20:00:00+09:00";
export const DEMO_TODAY = "2026-12-13";

interface Spec {
  slug: string;
  name: string;
  avatar: string;
  followers: number;
  views7: number;
  gain7: number;
  reactions7: number;
  paused: boolean;
  rules: Omit<PersonaRules, "schemaVersion" | "assetIds" | "allowedUrls" | "imagePolicy" | "needsSource"> & Partial<PersonaRules>;
  idea: string;
  draft: string;
  lines: string[];
}

export const DEMO_SPECS: Spec[] = [
  {
    slug: "marmot", name: "限界マーモット", avatar: "marmot", followers: 8420, views7: 68420, gain7: 426, reactions7: 3900, paused: false,
    rules: { audience: "働く人", tone: "短い独り言", endings: "〜してる。／〜だった。", bannedWords: ["実在の会社名", "上司の実名"], avoid: "実在の勤務先や個人の特定", imageStyle: "やわらかい立体イラスト", cta: "", pillars: ["通勤", "会議", "休日"], themeRatios: [{ theme: "通勤", pct: 40 }, { theme: "会議", pct: 35 }, { theme: "休日", pct: 25 }] },
    idea: "明日の朝は、月曜の眠気をネタにした短い一言を試しましょう。", draft: "月曜の朝、目覚ましを止めた記憶だけが出勤してる。",
    lines: ["満員電車で、つり革より先に心が折れた。", "会議の議題が「次の会議について」だった。", "休日の朝だけ、目覚ましより早く起きる。", "通勤中の音楽、三曲目で寝てた。", "定時のチャイムが今日いちばんの名曲。", "金曜の夜、何もしない予定で埋まってる。"],
  },
  {
    slug: "ai-maker", name: "AIで作ってみた", avatar: "robot", followers: 6150, views7: 52160, gain7: 318, reactions7: 2973, paused: false,
    rules: { audience: "個人開発者", tone: "試行錯誤を簡潔に", endings: "〜してみた。", bannedWords: ["必ず稼げる", "誰でも簡単"], avoid: "未検証の成功談", imageStyle: "画面キャプチャ中心", cta: "制作記録はnoteにまとめています", pillars: ["iPad", "制作過程"], themeRatios: [{ theme: "iPad", pct: 50 }, { theme: "制作過程", pct: 50 }] },
    idea: "制作中の画面に、読者への質問を添えてみましょう。", draft: "iPadだけでWebアプリを作るなら、最初に何を作りたい？",
    lines: ["iPadでボタンの位置を直すだけで1時間。でも動いた。", "今日の制作ログ：エラー文を読む練習から。", "ショートカットで朝の作業を1つ減らした。", "作りかけの画面、色だけ先に決めてみた。", "試作3つ目。前の2つは学びとして残す。", "コードを書く前に、紙に画面を描いてみた。"],
  },
  {
    slug: "madori", name: "間取り研究所", avatar: "room", followers: 4320, views7: 32400, gain7: 186, reactions7: 1847, paused: false,
    rules: { audience: "住まい好き", tone: "問いかけ", endings: "〜ですか？", bannedWords: ["絶対に安全", "耐震は問題なし"], avoid: "根拠のない建築上の断言", imageStyle: "見下ろしの部屋模型", cta: "", pillars: ["家具配置", "暮らし"], themeRatios: [{ theme: "家具配置", pct: 60 }, { theme: "暮らし", pct: 40 }] },
    idea: "家具の配置を二択で聞いてみましょう。", draft: "この部屋に机を置くなら窓際？ それともソファの横？",
    lines: ["ソファは壁付けと部屋の中央、どちらが好きですか？", "玄関に鏡を置くなら、左右どちら側に？", "6畳に本棚を置くなら、縦長と横長どちらに？", "キッチンの近くに食卓、それとも窓辺に？", "寝室にテレビを置く派ですか？", "収納は見せる派、隠す派？"],
  },
  {
    slug: "japan", name: "知らない日本", avatar: "japan", followers: 3680, views7: 24650, gain7: 123, reactions7: 1405, paused: false,
    rules: { audience: "旅好き", tone: "静かな描写", endings: "〜していた。", bannedWords: ["行ってきました"], avoid: "架空の訪問体験、生成画を実写と表示", imageStyle: "立体模型風の風景", cta: "", pillars: ["風景", "季節"], themeRatios: [{ theme: "風景", pct: 50 }, { theme: "季節", pct: 50 }] },
    idea: "旅先の朝を一場面だけ切り取ってみましょう。", draft: "旅先で早起きした朝。誰もいない商店街と、パン屋さんの灯り。",
    lines: ["冬の港町、湯気だけが動いていた。", "山あいの駅、時刻表に余白が多い。", "石段の途中で、季節が一段ぶん進んだ。", "川沿いの柳、風の向きを先に教えてくれる。", "朝市の声が、霧の向こうから届く。", "夕方の田んぼに、空がそのまま映っていた。"],
  },
  {
    slug: "trivia", name: "1分雑学研究所", avatar: "trivia", followers: 2190, views7: 12820, gain7: 57, reactions7: 731, paused: true,
    rules: { audience: "好奇心の強い読者", tone: "クイズ", endings: "〜でしょう？", bannedWords: ["諸説なし"], avoid: "出典未確認の断定", imageStyle: "電球と図解", cta: "", pillars: ["身近な疑問"], themeRatios: [{ theme: "身近な疑問", pct: 100 }], needsSource: true },
    idea: "答えを予想できるクイズ形式を試しましょう。", draft: "タコの心臓は何個あるでしょう？ 答えは3個。",
    lines: ["信号の青は、なぜ緑色に見えるのでしょう？", "カレンダーの曜日の並び、起源はどこでしょう？", "鉛筆の六角形には理由がある？", "冷蔵庫の野菜室が下にある理由は？", "雪の結晶はなぜ六角形？", "電車の座席、端が人気の理由は？"],
  },
];

const ts = (iso: string) => new Date(iso).toISOString();
const base = (id: string, at = ts("2026-10-01T09:00:00+09:00")) => ({ id, ownerId: DEMO_OWNER, createdAt: at, updatedAt: at });
const did = (prefix: string, n: number | string) => {
  const s = String(n).replace(/[^0-9a-f]/gi, "").padStart(12, "0").slice(-12);
  return `${prefix.padEnd(8, "0").slice(0, 8)}-0000-4000-8000-${s}`;
};

/** 合計 total を weights に比例配分（整数・合計一致） */
function distribute(total: number, weights: number[]): number[] {
  const W = weights.reduce((a, b) => a + b, 0) || 1;
  const raw = weights.map((w) => (total * w) / W);
  const out = raw.map(Math.floor);
  let rest = total - out.reduce((a, b) => a + b, 0);
  const order = raw.map((r, i) => [r - Math.floor(r), i] as const).sort((a, b) => b[0] - a[0]);
  for (let k = 0; rest > 0; k++, rest--) out[order[k % order.length]![1]]!++;
  return out;
}
const wave = (i: number, k: number) => 1 + 0.22 * Math.sin(i * 1.7 + k) + 0.12 * Math.cos(i * 0.9 + k * 2);

export function buildDemoSnapshot(): Snapshot {
  const now = ts(DEMO_START);
  const workspaces: Workspace[] = [{
    ...base("d0000000-0000-4000-8000-000000000001"), mode: "demo", globalStop: false, stopReason: null, timezone: "Asia/Tokyo",
    monthlyCapYen: 0, aiTextEnabled: true, aiImageEnabled: false, onboarded: true, version: 1,
  }];
  const accounts: Account[] = [], personas: Persona[] = [], connections: Connection[] = [], daily: AccountDaily[] = [];
  const posts: Post[] = [], revisions: Revision[] = [], snapshots: PostSnapshot[] = [], media: Media[] = [];
  const recs: Recommendation[] = [], sources: Source[] = [];
  const DAYS = 60;
  let pn = 0;

  DEMO_SPECS.forEach((s, k) => {
    const accId = did("a", k + 1);
    const remoteId = "90000000" + (k + 1);
    accounts.push({
      ...base(accId, ts(`2026-10-0${k + 1}T09:00:00+09:00`)), slug: s.slug, name: s.name, avatar: s.avatar, provider: "threads", remoteId,
      handle: `demo_${s.slug.replace(/-/g, "_")}`, connectionState: "connected", mode: "demo", paused: s.paused, level: 2, autoSend: !s.paused,
      lv3Grant: null, dailyCap: 2, minIntervalMin: 180, slots: ["07:30", "18:30"], weekdays: [0, 1, 2, 3, 4, 5, 6], monthlyCapYen: 0,
      personaVersion: 1, noteRssUrl: s.slug === "ai-maker" ? "https://note.com/demo_ai_maker/rss" : null, version: 1,
    });
    personas.push({
      ...base(did("ab", k + 1)), accountId: accId, version: 1, promptVersion: PROMPT_VERSION, sampleText: s.draft,
      rules: { schemaVersion: 1, assetIds: [s.avatar], allowedUrls: s.slug === "ai-maker" ? ["https://note.com/demo_ai_maker/"] : [], imagePolicy: "sometimes", needsSource: false, ...s.rules },
    });
    connections.push({ ...base(did("c", k + 1)), accountId: accId, secretRef: "demo:" + remoteId, scopes: ["threads_basic", "threads_content_publish", "threads_manage_insights"], expiresAt: null, connectionState: "connected", remoteId, username: `demo_${s.slug.replace(/-/g, "_")}` });
    const mediaId = did("e", k + 1);
    media.push({ ...base(mediaId), accountId: accId, objectKey: `/orbit/${s.avatar}.webp`, mime: "image/webp", sha256: contentHash(s.avatar), rights: "owned", alt: `${s.name}のキャラクター画像`, generated: false, label: `${s.name}（付属素材）` });
    if (s.slug === "ai-maker") {
      media.push({ ...base(did("e", 11)), accountId: accId, objectKey: "/orbit/write.webp", mime: "image/webp", sha256: contentHash("write"), rights: "owned", alt: "ノートと鉛筆の画像", generated: false, label: "制作メモ（付属素材）" });
      ["demo001", "demo002"].forEach((n, i) =>
        sources.push({ ...base(did("f", i + 1)), accountId: accId, canonicalUrl: `https://note.com/demo_ai_maker/n/${n}`, guid: `https://note.com/demo_ai_maker/n/${n}`, title: i ? "ショートカットで毎朝の作業を短くした話" : "iPadだけで家計簿アプリを作った記録", excerpt: i ? "3つの手順を1つにまとめた試行錯誤の記録です。" : "制作の手順と詰まったところをまとめました。", checkedAt: now, used: true }));
    }

    // 日次：閲覧数（期間ごとの合計を固定）
    const v = s.views7;
    const segs: [number, number, number][] = [
      [0, 6, v], [7, 13, Math.round(v / 1.186)], [14, 29, Math.round(v * 2.8 - v / 1.186)], [30, 59, Math.round((v * 3.8) / 1.234)],
    ];
    const viewsByAgo = new Array<number>(DAYS).fill(0);
    for (const [a, b, total] of segs) {
      const idx = Array.from({ length: b - a + 1 }, (_, i) => a + i);
      const parts = distribute(total, idx.map((i) => wave(i, k)));
      idx.forEach((i, j) => (viewsByAgo[i] = parts[j]!));
    }
    // フォロワー：期末 f、7日前の基準 f-g7、30日前 f-3.6*g7
    const f = s.followers, g7 = s.gain7, g30 = Math.round(g7 * 3.6), g60 = Math.round(g30 * 1.7);
    const anchor = (ago: number) => (ago <= 7 ? f - (g7 * ago) / 7 : ago <= 30 ? f - g7 - ((g30 - g7) * (ago - 7)) / 23 : f - g30 - ((g60 - g30) * (ago - 30)) / 30);
    for (let ago = 0; ago < DAYS; ago++) {
      const date = addDays(DEMO_TODAY, -ago);
      const fol = ago === 0 ? f : ago === 7 ? f - g7 : Math.round(anchor(ago) + 0.06 * g7 * Math.sin(ago * 2 + k) * Math.sin((Math.PI * Math.min(ago, 7)) / 7));
      daily.push({ ...base(did("d", k * 100 + ago + 1)), accountId: accId, localDate: date, followers: fol, views: viewsByAgo[ago]!, syncedAt: ago === 0 ? ts("2026-12-13T19:00:00+09:00") : fromJst(addDays(date, 1), "03:00") });
    }

    // 公開済み投稿（1日2件）と反応数
    const r7 = s.reactions7;
    const rsegs: [number, number, number][] = [[0, 6, r7], [7, 13, Math.round(r7 / 1.122)], [14, 29, Math.round(r7 * 2.75 - r7 / 1.122)], [30, 59, Math.round((r7 * 3.75) / 1.168)]];
    const lastPostAgo = s.paused ? 2 : 0;
    const hist: { id: string; ago: number; slot: number }[] = [];
    for (let ago = DAYS - 1; ago >= lastPostAgo; ago--) for (const slot of [0, 1]) {
      if (ago === 0 && slot === 1) continue; // 当日の夜枠はまだ（20:00時点で18:30は公開済みにする）
      hist.push({ id: did("b", ++pn), ago, slot });
    }
    // 当日 18:30 も公開済み
    if (!s.paused) hist.push({ id: did("b", ++pn), ago: 0, slot: 1 });
    for (const [a, b, total] of rsegs) {
      const inSeg = hist.filter((p) => p.ago >= a && p.ago <= b);
      const parts = distribute(total, inSeg.map((p, i) => wave(i + p.slot, k + 3) * (p.slot ? 1.25 : 1)));
      inSeg.forEach((p, i) => {
        const date = addDays(DEMO_TODAY, -p.ago);
        const pubAt = fromJst(date, s.slug === "ai-maker" && p.slot === 0 ? "12:15" : p.slot ? "18:30" : "07:30");
        const reactions = parts[i]!;
        const n = hist.indexOf(p);
        const text = `${s.lines[n % s.lines.length]}${n >= s.lines.length ? `（${date.slice(5).replace("-", "/")}）` : ""}`;
        const hasImg = (n + k) % 3 === 0;
        const age = Math.min(72, Math.floor((Date.parse(now) - Date.parse(pubAt)) / HOUR));
        posts.push({ ...base(p.id, pubAt), accountId: accId, state: "published", currentVersion: 1, scheduledAt: pubAt, publishedAt: pubAt, remotePostId: `demo_t_${pn}_${n}`, reason: null, flags: [], theme: s.rules.pillars[n % s.rules.pillars.length] ?? null, experimentArm: null, version: 3 });
        revisions.push({ ...base(did("bb", parseInt(p.id.slice(-12), 16)), pubAt), accountId: accId, postId: p.id, version: 1, text, mediaId: hasImg ? mediaId : null, alt: hasImg ? `${s.name}のキャラクター画像` : null, sourceIds: [], contentHash: contentHash(text, hasImg ? mediaId : null), approvedBy: "owner", approvedAt: pubAt, approvalMethod: "manual", rulesVersion: 1 });
        const views = Math.max(1, Math.round(reactions / (0.05 + ((n * 7 + k) % 15) / 1000)));
        const likes = Math.round(reactions * 0.7), replies = Math.round(reactions * 0.1), reposts = Math.round(reactions * 0.12);
        snapshots.push({ ...base(did("cc", parseInt(p.id.slice(-12), 16)), pubAt), accountId: accId, postId: p.id, observedAt: new Date(Date.parse(pubAt) + Math.max(age, 0) * HOUR).toISOString(), ageHours: Math.max(age, 0), views, likes, replies, reposts, quotes: reactions - likes - replies - reposts });
      });
    }
    recs.push({ ...base(did("9", k + 1)), accountId: accId, reason: s.idea, kind: "idea", beforeJson: {}, afterJson: { draft: s.draft }, appliedAt: null, revertedAt: null });
  });

  // 明日（12/14）の予約：参照画面と同じ 07:30／12:15／18:30／21:00
  const tomorrow = "2026-12-14";
  const sched: [number, string][] = [[0, "07:30"], [1, "12:15"], [2, "18:30"], [3, "21:00"]];
  for (const [k, time] of sched) {
    const s = DEMO_SPECS[k]!;
    const id = did("b", 9000 + k);
    const at = fromJst(tomorrow, time);
    const created = ts("2026-12-13T12:00:00+09:00");
    posts.push({ ...base(id, created), accountId: accounts[k]!.id, state: "scheduled", currentVersion: 1, scheduledAt: at, publishedAt: null, remotePostId: null, reason: null, flags: [], theme: s.rules.pillars[0] ?? null, experimentArm: null, version: 3 });
    revisions.push({ ...base(did("bb", 9000 + k), created), accountId: accounts[k]!.id, postId: id, version: 1, text: s.draft, mediaId: null, alt: null, sourceIds: [], contentHash: contentHash(s.draft), approvedBy: "owner", approvedAt: created, approvalMethod: "manual", rulesVersion: 1 });
  }
  // AI編集室の下書き・要確認・保留・失敗の例
  const extra: [number, Post["state"], string, string | null, string[]][] = [
    [0, "draft", "会議が終わった瞬間、次の会議の通知が鳴った。", null, []],
    [2, "review", "このレイアウトなら絶対に安全です。", "禁止語を含むため要確認", ["banned_word"]],
    [4, "held", "地球から月までの距離は約38万km。", "アカウント停止中のため保留", []],
    [3, "failed", "冬の朝、駅のホームに湯気が並んでいた。", "一時障害が続いたため停止しました（最大3回）。再予約できます", []],
  ];
  extra.forEach(([k, state, text, reason, flags], i) => {
    const id = did("b", 9100 + i);
    const created = ts("2026-12-13T15:00:00+09:00");
    posts.push({ ...base(id, created), accountId: accounts[k]!.id, state, currentVersion: 1, scheduledAt: state === "held" || state === "failed" ? ts("2026-12-13T18:30:00+09:00") : null, publishedAt: null, remotePostId: null, reason, flags, theme: null, experimentArm: null, version: 1 });
    const approved = state === "held" || state === "failed";
    revisions.push({ ...base(did("bb", 9100 + i), created), accountId: accounts[k]!.id, postId: id, version: 1, text, mediaId: null, alt: null, sourceIds: [], contentHash: contentHash(text), approvedBy: approved ? "owner" : null, approvedAt: approved ? created : null, approvalMethod: approved ? "manual" : null, rulesVersion: approved ? 1 : null });
  });

  // A/B実験（限界マーモット：画像あり9件／画像なし10件、15日経過）
  const expId = did("7", 1);
  const experiments: Experiment[] = [{ ...base(expId, ts("2026-11-28T09:00:00+09:00")), accountId: accounts[0]!.id, hypothesis: "画像を付けると公開24時間後の反応率が上がる", variable: "画像の有無", metric: "reaction_rate_24h", startAt: ts("2026-11-28T09:00:00+09:00"), endAt: ts("2026-12-26T09:00:00+09:00"), minN: 10, status: "running", config: { arms: ["画像あり", "画像なし"] } }];
  const marmotPosts = posts.filter((p) => p.accountId === accounts[0]!.id && p.state === "published" && p.publishedAt! >= ts("2026-11-28T09:00:00+09:00")).sort((a, b) => a.publishedAt!.localeCompare(b.publishedAt!)).slice(0, 19);
  const assignments: Assignment[] = marmotPosts.map((p, i) => ({ ...base(did("8", i + 1)), accountId: accounts[0]!.id, experimentId: expId, postId: p.id, arm: i % 2 === 0 && i < 18 ? "画像あり" : "画像なし" }));
  for (const a of assignments) {
    const p = posts.find((x) => x.id === a.postId)!;
    p.experimentArm = a.arm;
  }

  // 週次企画（調査データなし → 未調査）
  const pitches: Pitch[] = [
    { topic: "5分で読める家計の工夫", audience: "一人暮らしの社会人", samples: ["固定費を見直すなら、最初はどれから？", "レシートを撮るだけの記録、続いた理由。", "週に一度だけ家計簿を開く方法。", "コンビニに寄らない日の作り方。", "サブスクを数える日を月1回つくる。", "まとめ買いは得？ 迷ったときの考え方。", "財布の中身を減らすと何が変わる？", "家計の目標を1つだけ決めるなら？", "光熱費の明細、どこを見ますか？", "今月の小さな節約、ひとつ教えてください。"] },
    { topic: "道具の手入れ研究室", audience: "物を長く使いたい人", samples: ["革靴の手入れ、最初にそろえる道具は？", "包丁を研ぐ頻度、どれくらい？", "傘を長持ちさせる干し方。", "鍋の焦げ、何で落としますか？", "文房具の手入れという習慣。", "自転車のチェーン、最後に拭いたのはいつ？", "木のまな板の乾かし方。", "眼鏡の拭き方、正解はある？", "スニーカーの洗い方の工夫。", "手入れして使い続けている物は？"] },
    { topic: "まちの小さな看板", audience: "散歩好き", samples: ["手書きの看板に惹かれる理由。", "昔の電話番号が残る看板。", "看板の書体を観察する散歩。", "閉店した店の看板が残る道。", "看板の色あせ方にも季節がある。", "ひらがなだけの看板を探す日。", "看板の矢印の向きの話。", "商店街の看板の高さ比べ。", "看板の英語表記の工夫。", "あなたの町の好きな看板は？"] },
  ].map((p, i) => ({
    ...base(did("6", i + 1), ts("2026-12-07T09:00:00+09:00")), week: "2026-W50", ...p, evidence: [], sustainability: "週3回の更新を想定（要検証）", effort: "中", monetization: "未検証の仮説：関連記事への誘導", risks: "実在の店舗・人物の特定を避ける", researched: false, decision: "pending" as const, createdAccountId: null,
  }));

  const ledger: LedgerEntry[] = [
    { date: "2026-12-01", medium: "note メンバーシップ", kind: "revenue", amount: "4800", currency: "JPY", rate: "1", yen: "4800", estimated: false, memo: "12月分（手入力）" },
    { date: "2026-12-05", medium: "アフィリエイト", kind: "revenue", amount: "25.40", currency: "USD", rate: "152.30", yen: "3868", estimated: false, memo: "11月確定分" },
    { date: "2026-12-10", medium: "アフィリエイト", kind: "revenue", amount: "12.00", currency: "USD", rate: null, yen: null, estimated: false, memo: "レート未入力（未換算）" },
    { date: "2026-12-12", medium: "note 有料記事", kind: "revenue", amount: "1500", currency: "JPY", rate: "1", yen: "1500", estimated: true, memo: "推計（未確定）" },
    { date: "2026-12-03", medium: "素材サイト", kind: "cost", amount: "1100", currency: "JPY", rate: "1", yen: "1100", estimated: false, memo: "画像素材" },
    { date: "2026-11-02", medium: "note メンバーシップ", kind: "revenue", amount: "4200", currency: "JPY", rate: "1", yen: "4200", estimated: false, memo: "11月分" },
    { date: "2026-11-15", medium: "素材サイト", kind: "cost", amount: "1100", currency: "JPY", rate: "1", yen: "1100", estimated: false, memo: "画像素材" },
  ].map((e, i) => ({ ...base(did("5", i + 1)), accountId: null, externalRef: null, jobId: null, ...e, kind: e.kind as "revenue" | "cost" }));

  return {
    workspaces, accounts, personas, connections, sources, media, posts, revisions, deliveries: [], jobs: [], account_daily: daily,
    post_snapshots: snapshots, experiments, assignments, pitches, recommendations: recs, ledger, reservations: [], audit_events: [], oauth_states: [],
  };
}

export const DEMO_DAY_MS = DAY;

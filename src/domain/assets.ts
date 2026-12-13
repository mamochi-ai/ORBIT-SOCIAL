/**
 * 付属素材45点の用途表。ID・配信パスは assets.json と同一。
 * 注: assets.json / ASSET-GUIDE.md の login〜quota の10点は用途ラベルが画像内容と1つずれている。
 * 所有者の決定（2026-12-13）により、画像内容どおりのラベル（label・purpose）を正とする。
 * 提供資料の原本ラベルは参照用に guideLabel に残す（画面では使わない）。
 */
export const ASSETS = {
  logo: { label: "ロゴ", purpose: "ブランド（ヘッダー）" },
  marmot: { label: "限界マーモット", purpose: "アカウント" },
  robot: { label: "AIで作ってみた", purpose: "アカウント" },
  room: { label: "間取り研究所", purpose: "アカウント" },
  japan: { label: "知らない日本", purpose: "アカウント" },
  trivia: { label: "1分雑学研究所", purpose: "アカウント" },
  editor: { label: "編集長", purpose: "AI編集長の提案" },
  write: { label: "文章生成", purpose: "AI編集室・文章" },
  image: { label: "画像生成", purpose: "AI編集室・画像" },
  calendar: { label: "投稿予定", purpose: "投稿予定" },
  analytics: { label: "分析", purpose: "その他メニュー・分析" },
  revenue: { label: "収益", purpose: "その他メニュー・収支" },
  running: { label: "運転中", purpose: "自動運転中の状態" },
  paused: { label: "一時停止", purpose: "一時停止中の状態" },
  launch: { label: "新規企画", purpose: "その他メニュー・企画" },
  writer: { label: "ライター", purpose: "AI編集部" },
  designer: { label: "デザイナー", purpose: "AI編集部" },
  analyst: { label: "分析担当", purpose: "AI編集部" },
  researcher: { label: "調査担当", purpose: "AI編集部" },
  manager: { label: "運用管理", purpose: "AI編集部" },
  accountant: { label: "経理", purpose: "AI編集部" },
  thinking: { label: "思考中", purpose: "AI思考中" },
  generating: { label: "投稿生成中", purpose: "生成ジョブ実行中" },
  success: { label: "投稿完了", purpose: "公開済み" },
  failed: { label: "投稿失敗", purpose: "失敗・保留" },
  offline: { label: "通信エラー", purpose: "オフライン・接続エラー" },
  approval: { label: "承認待ち", purpose: "要確認・承認待ち" },
  goal: { label: "目標達成", purpose: "目標達成" },
  followers: { label: "フォロワー増加", purpose: "フォロワー増加" },
  trending: { label: "急上昇", purpose: "急上昇の投稿" },
  login: { label: "ログイン", purpose: "ログイン画面", guideLabel: "API上限警告" },
  setup: { label: "初期設定", purpose: "初回設定・設定メニュー", guideLabel: "ログイン" },
  register: { label: "新規登録", purpose: "アカウント追加・連携", guideLabel: "初期設定" },
  persona: { label: "人格設定", purpose: "人格設定", guideLabel: "新規登録" },
  empty: { label: "投稿なし", purpose: "空状態", guideLabel: "人格設定" },
  collecting: { label: "集計中", purpose: "集計中・データ待ち", guideLabel: "投稿なし" },
  discover: { label: "ジャンル発掘", purpose: "週次企画", guideLabel: "集計中" },
  experiment: { label: "A/Bテスト", purpose: "その他メニュー・実験", guideLabel: "ジャンル発掘" },
  monetized: { label: "収益化達成", purpose: "収支の黒字月", guideLabel: "A/Bテスト" },
  quota: { label: "API上限警告", purpose: "予算・上限警告", guideLabel: "収益化達成" },
  wordmark: { label: "横型ロゴ", purpose: "ログイン・初回設定" },
  splash: { label: "起動画面", purpose: "アプリ内起動画面" },
  backdrop: { label: "背景装飾", purpose: "初回設定の背景" },
  "app-icon": { label: "ホームアイコン", purpose: "manifest 512px（PNG）／設定画面" },
  favicon: { label: "ファビコン", purpose: "タブアイコン（PNG）／フッター" },
} as const satisfies Record<string, { label: string; purpose: string; guideLabel?: string }>;

export type AssetId = keyof typeof ASSETS;
export const ASSET_IDS = Object.keys(ASSETS) as AssetId[];
export const assetSrc = (id: AssetId, base = process.env.NEXT_PUBLIC_BASE_PATH ?? "") => `${base}/orbit/${id}.webp`;
export const assetLabel = (id: AssetId) => ASSETS[id].label;

# 進捗

## 段階

1. **デモの縦の一巡**（完了）：5アカウント切替 → 素材選択 → 投稿案編集 → 承認 → 予約 → 仮想時刻で模擬公開 → 分析反映、再読み込みで保持、外部送信0、デモのリセット・時刻送り。
2. **全機能をデモで動作**（完了）：アカウント・人格・運用ルール・自動化レベル、AI編集室（生成・比較・画像・代替テキスト・チェック・CSV取込・RSS）、投稿予定（月・週・リスト、衝突警告、回復操作）、分析、実験、企画、収支、設定（停止・予算・連携・監査ログ）。
3. **本番実装**（完了・実機確認待ち）：Supabase マイグレーション（RLS・原子的関数）、Supabase リポジトリ、Threads／OAuth／暗号化保存／Storage／OpenAI／RSS アダプター、`/api` 経路、定期実行（HMAC 署名）、認可の更新。
4. **テスト**（完了）：受け入れ基準 01〜19 の自動テスト、外部契約テスト、DB 検査、4画面幅のブラウザテスト。結果は `docs/ACCEPTANCE-RESULTS.md`。

## 提供資料の不足・不一致

| 資料 | 状況 | 対応 |
|---|---|---|
| `MASTER-PROMPT.md` | 最初の資料一式に含まれず、全文を `ORBIT-Instructions.txt` で先に受領。その後 `ORBIT-Docs.zip` でファイルとして受領（内容は同一） | `docs/MASTER-PROMPT.md` に配置 |
| `ACCEPTANCE.md` | 同上 | `docs/ACCEPTANCE.md` に配置。結果は `docs/ACCEPTANCE-RESULTS.md` に記録 |
| `ASSET-GUIDE.md` | 追加で受領（プロジェクト直下に配置済み） | — |
| `reference/ORBIT-Dashboard.png` | 追加で受領（配置済み） | 概要画面をこの画像に合わせて再現 |
| 素材の用途ラベル | `assets.json`／`ASSET-GUIDE.md` の **login・setup・register・persona・empty・collecting・discover・experiment・monetized・quota** の10点で、ラベルが画像内容と1つずつずれている（例：login.webp は扉と鍵の絵なのにラベルは「API上限警告」、quota.webp は警告メーターの絵なのにラベルは「収益化達成」） | **確定（所有者の指示、2026-12-13）**：画像の内容どおりのラベルで使う。ID とパスは変えない。提供資料の原本は書き換えず、原本ラベルは参照用に `src/domain/assets.ts` の `guideLabel` に残す。対応は `tests/unit/assets.test.ts` で固定 |
| 配色 | `ASSET-GUIDE.md` の背景 `#23272f`・カード `#2d323c` が、`SPEC.md`／参照HTMLの `#11141D`・`#1D2130` と異なる | **確定（所有者の指示、2026-12-13）**：完成イメージ（参照HTML・PNG）と `SPEC.md` の配色を採用 |
| `START-HERE.md` に記載の資料 | 上記以外は揃っています | — |

## 既知の制限・今後

- 投稿予定のリスト表示は過去の公開済みも時系列で並べます（将来分を先頭にする切替は未実装）。
- 本番の画像アップロードは base64 で `/api` に送ります（8MB 上限）。大きな画像の直接アップロード（署名付きアップロードURL）は未実装。
- 週次企画の自動生成（有料AI）は本番の定期実行に未接続で、企画の採用・保留・却下の操作のみ実装済み。

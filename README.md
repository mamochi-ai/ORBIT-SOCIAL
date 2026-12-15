# ORBIT SOCIAL

1人の運営者が複数の Threads 媒体を運営するための日本語 PWA です。
実装指示は `docs/MASTER-PROMPT.md`、設計は `docs/SPEC.md`、受け入れ基準は `docs/ACCEPTANCE.md`、完成イメージは `reference/ORBIT-Dashboard.png`、素材は `public/orbit/`（45点）を使っています。

- **デモ**：APIキーなしで全機能を試せます。外部への送信・課金は行いません（模擬アダプター＋仮想時刻）。
- **本番**：Supabase（認証・DB・保存）、Threads API、有料AI（任意）、note RSS をアダプター経由で接続します。
  本番は「全体停止・予算0円・AIオフ・未連携」から始まり、本人の操作で1アカウント・1投稿ずつ開始します。

> この実装作業では、実投稿・課金・外部デプロイ・本物のアカウント作成は行っていません。

## 構成

| 場所 | 内容 |
|---|---|
| `src/domain` | 型・状態・計算規則（純粋関数）：時刻(JST)、チェック、予約衝突、分析、予算、実験、RSS、CSV、生成スキーマ、素材表 |
| `src/core` | `OrbitService`（全機能の業務処理）、`DeliveryWorker`（配信・照合・指標同期）、`Repo` 契約、`MemoryRepo` |
| `src/demo` | 模擬アダプター（Threads・OAuth・保存・生成・RSS、障害注入つき）とデモデータ |
| `src/server` | 本番：環境変数、Supabase リポジトリ、Threads／OpenAI／RSS／Storage／暗号化アダプター、API 共通処理、署名 |
| `src/client` | API 経路表（クライアントとサーバーで共有、zod 検証）、HTTP クライアント、デモクライアント |
| `src/ui` | 画面（概要／アカウント／投稿予定／AI編集室／分析／実験／企画／収支／設定、初回設定） |
| `app` | Next.js App Router。`/api/[...path]`、`/api/health`、`/api/internal/tick`、`/api/threads/callback`、`/api/threads/uninstall`、`/api/threads/delete`、`/auth/callback` |
| `supabase/migrations` | テーブル・制約・RLS・原子的処理の関数 |
| `supabase/cron.sql` | 毎分の定期実行（Supabase Cron + pg_net、Vault の秘密を使用） |
| `tests/unit` | 受け入れ基準・外部契約・素材の自動テスト（vitest） |
| `tests/db` | 実 Postgres 16 でのマイグレーション検査（所有者境界・二重実行・予算の同時実行など） |
| `tests/e2e` | ブラウザテスト（Playwright）。4画面幅のスクリーンショットを `docs/screenshots` に保存 |

デモと本番は同じ `OrbitService` を使い、差し替えるのはリポジトリとアダプターだけです。
デモのデータはブラウザの IndexedDB（`orbit-social-demo`）に保存し、本番のデータとは混ざりません。

## デモの起動

```bash
npm install          # .npmrc で legacy-peer-deps を有効化済み
npm run build && npm start   # または npm run dev
```

ブラウザで開き、「デモで始める」を選びます。設定画面の「デモの操作」で仮想時刻を進める（+1分／+1時間／+1日／日時指定）、
障害の再現（認可切れ・画像取得失敗・一時障害・公開後の応答途切れ など）、デモのリセットができます。

## テスト

```bash
npm run lint        # ESLint
npm run typecheck   # tsc --noEmit（strict）
npm test            # 単体・受け入れ・契約・素材（vitest）
npm run test:db     # 一時的な Postgres 16 でマイグレーションと制約を検査（postgres 実行ファイルが必要）
npm run build       # 本番ビルド
npm run test:e2e    # Playwright（ビルド済みのアプリを port 3100 で起動して実行）
```

最新の結果と受け入れ基準ごとの証跡は [`docs/ACCEPTANCE-RESULTS.md`](docs/ACCEPTANCE-RESULTS.md) にあります。

## 本番の準備（初回接続）

1. **Supabase プロジェクト**を作成し、`supabase/migrations/*.sql` をファイル名の順に適用します（`supabase db push` または SQL エディター）。作成画面の「新しい表へのAPIアクセスを自動で許可」はオフのままで構いません（必要な権限は `20261215000000_grants.sql` で付与します）。
   認証は「メール（ワンタイムリンク）」を有効にし、リダイレクト先に `https://<公開URL>/auth/callback` を登録します。
   メールアプリ内のブラウザで開くとリンクでのログインが完了しないことがあるため、Authentication → Emails の「Magic Link」テンプレートに確認コード `{{ .Token }}` を追記し、アプリの「コードでログイン」からも入れるようにします。
2. **環境変数**を `.env.example` に従ってホストの秘密管理領域に設定します（リポジトリに入れない）。
   - `ORBIT_SECRET_ENCRYPTION_KEY`：`openssl rand -base64 32` で作成した32バイト鍵
   - `ORBIT_INTERNAL_SIGNING_KEY`：定期実行の署名鍵（十分に長い乱数）
3. **Threads（Meta）アプリ**を作成し、権限 `threads_basic`・`threads_content_publish`・`threads_manage_insights` を申請、
   リダイレクトURIに `https://<公開URL>/api/threads/callback` を、アンインストール用コールバックに `https://<公開URL>/api/threads/uninstall`、削除用コールバックに `https://<公開URL>/api/threads/delete` を登録して `THREADS_APP_ID`／`THREADS_APP_SECRET` を設定します。
4. アプリを開き「本番で始める」→ メールでログイン → タイムゾーン（Asia/Tokyo）を確定。
   ワークスペースは **全体停止・予算0円・AIオフ** で作成されます。不足している設定は画面に一覧表示されます（`/api/health` は有無だけを返します）。
5. アカウントを1つ作成 → 「Threadsで認可する」→ 戻ってきたら「連携先を確認」で、表示された **ID とユーザー名を本人が確認して紐付けを確定**します。
6. 定期実行：`supabase/cron.sql` の冒頭にある Vault 登録を行ってから実行します（毎分 `/api/internal/tick` を HMAC 署名つきで呼びます）。
7. 開始：投稿を1件だけ作成 → 承認 → 予約 → 対象アカウントの「予約送信」をオン → 全体停止を解除。
   **外部への公開テストは、別途の許可を得てから行ってください。**

有料AIは `OPENAI_API_KEY`・`OPENAI_TEXT_MODEL`（必要なら `OPENAI_IMAGE_MODEL`）と単価 `ORBIT_PRICE_*_YEN` を設定し、設定画面で月の予算とAIのオンを本人が選んだときだけ使います。単価が未設定なら「単価不明」として呼び出さずに保留します。

## 停止の手順

- **すべて停止**：設定 →「すべて停止」。予約は「保留」に移り、新しい送信は0件になります。処理中の送信は撤回できません（件数を表示）。
- **個別停止**：アカウント →「一時停止」。そのアカウントの予約のみ保留します。
- **再開**：フラグを戻すだけで、保留分や時刻を過ぎた分を一括送信しません。本人が選んで再予約します。
- **完全停止**：Supabase で `select cron.unschedule('orbit-tick');` を実行し、必要なら Threads 側でアプリの連携を解除します。
- **連携の解除**：アカウント →「連携を解除」。予約は保留になり、認証情報は削除されます。

## DB のマイグレーションと復旧

- マイグレーションは追記のみ（既存ファイルを書き換えない）。適用前に `npm run test:db` で検査します。
- 復旧：Supabase の自動バックアップ／PITR から復元 → `supabase/migrations` を再適用（冪等でない変更は新しい番号のファイルで行う）。
- 復元後の確認：`publishing`／`unknown` の投稿は外部の投稿履歴と照合されるまで再送されません（照合は定期実行が行い、見つからない場合は本人が「未公開を確認」してから再予約）。
- 暗号化鍵を交換する場合は、全アカウントの連携を解除してから鍵を差し替え、再連携します（旧鍵で暗号化した認証情報は読めなくなるため）。

## 安全上の約束（実装済み）

- 所有者はログインセッションからのみ決め、入力の owner_id は受け付けません。全テーブルに RLS、全クエリで owner_id を明示。
- 認証情報は AES-256-GCM で暗号化して `secrets` 表（RLS で一般ロールから不可視）に保存し、DB には参照だけを置きます。ログ・監査・エラーに秘密を出しません。
- OAuth の state はハッシュで保存し、10分・1回限り・接続先アカウントに紐付け。
- 予約送信は「版」に紐づく承認が必要。編集すると承認と予約は無効になり、再承認が必要です。
- 配信は投稿×版ごとに1件の送信記録とリース（ロック）で二重送信を防ぎ、公開要求の前に段階を記録します。応答が途切れた場合は「結果不明」とし、外部の投稿履歴と照合するまで再送しません。
- 確実に未送信の一時障害のみ 1／5／15分で最大3回再試行。予定から15分を超えたら送らずに保留します。
- 予算は送信前に原子的に予約（同時実行でも上限を超えない）。0円なら有料処理を呼びません。

## 未確認・実機確認待ちの項目

- Threads API の実機挙動（審査・権限・レート制限の実数値、コンテナ処理時間、`alt_text`／`is_made_with_ai` の反映）。実装は 2026年12月時点の公式資料に基づき、契約テストは模擬応答で確認しています。
- Threads のユーザー指標 `views` は公式説明では「プロフィールの表示回数」です。媒体の日次「閲覧数」として保存していますが、投稿の表示回数の合計とは定義が異なります。運用開始前に定義を確認し、必要なら投稿指標の合計へ切り替えてください。
- `followers_count` は期間指定ができないため、日次の値は同期した時点の値です（過去日の遡及取得はできません）。
- OpenAI のモデル名・単価は環境変数で指定する前提です（実費は請求側で確定。台帳には設定単価で記録し、推計か確定かを区別します）。
- Supabase Cron／pg_net／Vault の実環境での動作、メールログインの到達性。
- 本番デプロイ先（ホスティング）の選定とセキュリティヘッダーの最終確認。

## 提供資料について（不足・不一致）

`docs/PROGRESS.md` の「提供資料の不足・不一致」を参照してください。

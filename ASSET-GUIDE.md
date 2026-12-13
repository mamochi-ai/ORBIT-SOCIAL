# ORBIT SOCIAL | Claude Codeへの指示
public/orbit をプロジェクトの public に統合し、/orbit/editor.webp の形式で参照してください。画像の再生成、絵文字への置換、円形の切り抜きは避け、object-fit: contain で表示します。png は編集用原本です。
背景 #23272f、カード #2d323c。ロゴ40px、アカウント48px、機能カード64px、編集長と企画提案112pxを推奨します。

- logo ブランド
- marmot 限界マーモット
- robot AIで作ってみた
- room 間取り研究所
- japan 知らない日本
- trivia 1分雑学研究所
- editor AI編集長
- write 文章生成
- image 画像生成
- calendar 投稿予約
- analytics 反応分析
- revenue 収益管理
- running 自動運転中
- paused 一時停止中
- launch 新規アカウント企画

状態はテキストでも併記し、操作ボタンとは分けてください。アニメーションは任意で running のみに orbit.css の orbit-running クラスを使用します。

## 全45点の対応表
画面の画像は次の名前を使い、再生成しないでください。assets.json に配信パスを記載しています。配信先がサブディレクトリの場合はベースパスを付けてください。
ホーム画面には /orbit/icon-180.png、manifest には icon-192.png と app-icon.png（512px）、タブには favicon.png を使用。splash はアプリ内の起動画面用です。背景と起動画面、ホームアイコンは背景色付きです。

- logo　ロゴ
- marmot　限界マーモット
- robot　AIで作ってみた
- room　間取り研究所
- japan　知らない日本
- trivia　1分雑学研究所
- editor　編集長
- write　文章生成
- image　画像生成
- calendar　投稿予定
- analytics　分析
- revenue　収益
- running　運転中
- paused　一時停止
- launch　新規企画
- writer　ライター
- designer　デザイナー
- analyst　分析担当
- researcher　調査担当
- manager　運用管理
- accountant　経理
- thinking　思考中
- generating　投稿生成中
- success　投稿完了
- failed　投稿失敗
- offline　通信エラー
- approval　承認待ち
- goal　目標達成
- followers　フォロワー増加
- trending　急上昇
- login　API上限警告
- setup　ログイン
- register　初期設定
- persona　新規登録
- empty　人格設定
- collecting　投稿なし
- discover　集計中
- experiment　ジャンル発掘
- monetized　A/Bテスト
- quota　収益化達成
- wordmark　横型ロゴ
- splash　起動画面
- backdrop　背景装飾
- app-icon　ホームアイコン
- favicon　ファビコン
